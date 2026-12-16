import api from "../services/api";

// True inside the desktop app (Wails on WebView2). There the app does not use
// browser downloads or window.print(): both hand the file to the WebView2
// browser process, and when that fails the whole app closes. Files are sent
// to the backend instead, which opens the Windows Save As dialog so the user
// picks the folder and the name.
export function isDesktopApp() {
  return typeof window !== "undefined" && !!window.chrome?.webview;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The backend opens the Save As dialog in the background; wait for the user's
// choice. No time limit: the dialog may stay open as long as the user needs.
async function waitForDialog(id) {
  for (;;) {
    await sleep(400);
    const res = await api.get(`/exports/${id}`);
    if (res.data.status !== "pending") return res.data;
  }
}

// Saves blob as fileName (suggested name).
// Returns { desktop, cancelled, name, path }.
export async function saveFile(blob, fileName) {
  if (isDesktopApp()) {
    const res = await api.post(`/exports?name=${encodeURIComponent(fileName)}&reveal=1`, blob, {
      headers: { "Content-Type": "application/octet-stream" },
    });
    const result = res.data.status === "pending" ? await waitForDialog(res.data.id) : res.data;
    if (result.status === "error") throw new Error(result.error || "The file could not be saved.");
    return { desktop: true, cancelled: result.status === "cancelled", name: result.name || fileName, path: result.path || "" };
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { desktop: false, cancelled: false, name: fileName, path: "" };
}

// Toast for a save result: { severity, summary, detail, life }.
export function savedToast(label, result) {
  if (result.cancelled) return { severity: "info", summary: label, detail: "Not saved (cancelled).", life: 3000 };
  return { severity: "success", summary: label, detail: result.desktop ? `Saved to ${result.path}` : result.name, life: 6000 };
}

// Message of a failed save, for the error toast.
export function saveErrorText(error, fallback) {
  return error?.response?.data?.error || error?.message || fallback;
}
