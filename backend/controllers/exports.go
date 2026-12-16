package controllers

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
)

// ExportDir is where generated files (report PDF, raw data PDF, CSV) go when
// no Save As dialog is available. The working directory is pinned to the
// folder of the .exe, so this is <app folder>\exports.
//
// The desktop app (Wails / WebView2) does not use browser downloads or
// window.print(): those hand the file to the WebView2 browser process, and a
// failure there closes the whole app. The frontend sends the finished file
// here instead.
const ExportDir = "exports"

const maxExportBytes = 50 << 20 // 50 MB

var unsafeNameChars = regexp.MustCompile(`[^A-Za-z0-9._() -]+`)

// exportName keeps only a plain file name with a .pdf or .csv extension.
func exportName(name string) (string, error) {
	name = filepath.Base(strings.ReplaceAll(strings.TrimSpace(name), "\\", "/"))
	name = strings.Trim(unsafeNameChars.ReplaceAllString(name, "_"), ". ")
	ext := strings.ToLower(filepath.Ext(name))
	if ext != ".pdf" && ext != ".csv" {
		return "", fmt.Errorf("only .pdf and .csv files can be saved")
	}
	if strings.TrimSuffix(name, filepath.Ext(name)) == "" {
		name = "export" + ext
	}
	return name, nil
}

// freePath returns dir/name, or dir/name (2), (3) ... when the name is taken,
// so an earlier export is never overwritten.
func freePath(dir, name string) string {
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	p := filepath.Join(dir, name)
	for i := 2; ; i++ {
		if _, err := os.Stat(p); os.IsNotExist(err) {
			return p
		}
		p = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", base, i, ext))
	}
}

// SaveDialogFunc asks the user where to save a file and returns the chosen
// path, or "" when the dialog was cancelled. The desktop app sets it (Wails
// runtime.SaveFileDialog, see desktop/main.go); without it files go to the
// exports folder.
type SaveDialogFunc func(defaultName string) (string, error)

var (
	saveDialogMu sync.Mutex
	saveDialog   SaveDialogFunc

	exportJobs   = map[string]*exportJob{}
	exportJobsMu sync.Mutex
)

// SetSaveDialog installs the Save As dialog used by SaveExport.
func SetSaveDialog(fn SaveDialogFunc) {
	saveDialogMu.Lock()
	saveDialog = fn
	saveDialogMu.Unlock()
}

func currentSaveDialog() SaveDialogFunc {
	saveDialogMu.Lock()
	defer saveDialogMu.Unlock()
	return saveDialog
}

// exportJob is one file waiting for the user to pick a place in the dialog.
type exportJob struct {
	Status string `json:"status"` // pending, saved, cancelled, error
	Name   string `json:"name,omitempty"`
	Path   string `json:"path,omitempty"`
	Error  string `json:"error,omitempty"`
}

func newJobID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// SaveExport saves the request body. Query: name (file name, .pdf or .csv).
//
// With a Save As dialog (desktop app) the dialog is opened in the background
// and the call returns at once with {id, status: "pending"}; the frontend then
// asks GET /api/exports/:id until the user has chosen a place or cancelled.
// The request itself never waits for the dialog, so a dialog that needs the
// window's UI thread cannot block the request that is being served on it.
//
// Without a dialog the file goes to the exports folder ({status: "saved"});
// reveal=1 then shows it in Explorer.
func SaveExport(c *gin.Context) {
	name, err := exportName(c.Query("name"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxExportBytes)
	data, err := c.GetRawData()
	if err != nil || len(data) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "the file is empty or larger than 50 MB"})
		return
	}

	if dialog := currentSaveDialog(); dialog != nil {
		id := newJobID()
		exportJobsMu.Lock()
		exportJobs[id] = &exportJob{Status: "pending", Name: name}
		exportJobsMu.Unlock()
		go runSaveDialog(id, name, data, dialog)
		c.JSON(http.StatusAccepted, gin.H{"id": id, "status": "pending"})
		return
	}

	if err := os.MkdirAll(ExportDir, os.ModePerm); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "cannot create the exports folder: " + err.Error()})
		return
	}
	target := freePath(ExportDir, name)
	if err := os.WriteFile(target, data, 0o644); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "cannot write the file: " + err.Error()})
		return
	}
	abs, err := filepath.Abs(target)
	if err != nil {
		abs = target
	}
	if c.Query("reveal") == "1" {
		revealInExplorer(abs)
	}
	c.JSON(http.StatusOK, gin.H{"status": "saved", "name": filepath.Base(target), "path": abs})
}

// runSaveDialog shows the dialog and writes the file where the user chose.
func runSaveDialog(id, name string, data []byte, dialog SaveDialogFunc) {
	result := exportJob{Name: name}
	defer func() {
		if r := recover(); r != nil {
			result = exportJob{Status: "error", Name: name, Error: fmt.Sprint("save dialog failed: ", r)}
		}
		exportJobsMu.Lock()
		exportJobs[id] = &result
		exportJobsMu.Unlock()
	}()

	path, err := dialog(name)
	switch {
	case err != nil:
		result.Status, result.Error = "error", "save dialog failed: "+err.Error()
	case path == "":
		result.Status = "cancelled"
	default:
		// The user may type a name without the extension.
		want := filepath.Ext(name)
		if !strings.EqualFold(filepath.Ext(path), want) {
			path += want
		}
		if err := os.WriteFile(path, data, 0o644); err != nil {
			result.Status, result.Error = "error", "cannot write the file: "+err.Error()
			return
		}
		result.Status, result.Name, result.Path = "saved", filepath.Base(path), path
	}
}

// ExportStatus reports a dialog save started by SaveExport. A finished
// result is answered once and then forgotten.
func ExportStatus(c *gin.Context) {
	id := c.Param("id")
	exportJobsMu.Lock()
	job, ok := exportJobs[id]
	if ok && job.Status != "pending" {
		delete(exportJobs, id)
	}
	exportJobsMu.Unlock()
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "unknown save request"})
		return
	}
	c.JSON(http.StatusOK, job)
}

// revealInExplorer opens Windows Explorer with the file selected. Explorer
// returns exit code 1 even on success, so the result is not checked.
func revealInExplorer(path string) {
	if runtime.GOOS != "windows" {
		return
	}
	_ = exec.Command("explorer.exe", "/select,", path).Start()
}
