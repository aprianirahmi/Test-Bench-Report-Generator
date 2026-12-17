package database

import (
	"log"
	"os"
	"strings"
	"time"

	"valve_database/models"
	"valve_database/utils"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func ConnectDB() *gorm.DB {
	dbPath := os.Getenv("DB_PATH")
	if dbPath == "" {
		dbPath = "./data.db"
	}

	dsn := dbPath + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)"

	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Warn),
	})
	if err != nil {
		log.Fatalf("Database connection failed: %v", err)
	}

	sqlDB, err := db.DB()
	if err == nil {
		sqlDB.SetMaxOpenConns(10)
		sqlDB.SetMaxIdleConns(5)
		sqlDB.SetConnMaxLifetime(1 * time.Hour)
	}

	// RepairJob must be migrated before TestRecord, which references it.
	// TestRecord.valve_id changed from NOT NULL to nullable (manual tests have
	// no valve); AutoMigrate rebuilds that table once, keeping its rows.
	if err = db.AutoMigrate(&models.Valve{}, &models.User{}, &models.Settings{}, &models.RepairJob{}, &models.TestRecord{}, &models.RecordingDraft{}); err != nil {
		log.Fatalf("Table migration failed: %v", err)
	}

	initDefaultSettings(db)

	log.Println("Database connection and schema ready.")
	return db
}

// Node IDs of the TFI valve test bench on ctrlX CORE (OPC UA, namespace 2).
const (
	measBase       = "ns=2;s=plc/app/Application/sym/GVL_Measurement/g_structControllerMeas/structScaledValuePort/"
	analogNode     = measBase + "arAnalogSensorScaledValues/"
	feedbackNode   = measBase + "arFeedbacksScaledValues/"
	commandNode    = "ns=2;s=plc/app/Application/sym/GVL_UserInput/g_structUserPort/structVirtualInput/rCommand"
	oldPlaceholder = "ns=2;s=testbench/"
)

// defaultNodes pairs every sensor field of the settings with its default.
func defaultNodes(s *models.Settings) []struct {
	field *string
	value string
} {
	return []struct {
		field *string
		value string
	}{
		{&s.PressureNode1, analogNode + "3"},
		{&s.PressureNode2, analogNode + "4"},
		{&s.FlowNode1, analogNode + "1"},
		{&s.FlowNode2, analogNode + "2"},
		{&s.OilTempNodeID, analogNode + "6"},
		{&s.CommandNode1, commandNode + "1"},
		{&s.CommandNode2, commandNode + "2"},
		{&s.CommandNode3, commandNode + "3"},
		{&s.CommandNode4, commandNode + "4"},
		{&s.CommandNode5, commandNode + "5"},
		{&s.CommandNode6, commandNode + "6"},
		{&s.FeedbackNode1, feedbackNode + "1"},
		{&s.FeedbackNode2, feedbackNode + "2"},
		{&s.FeedbackNode3, feedbackNode + "3"},
		{&s.FeedbackNode4, feedbackNode + "4"},
		{&s.FeedbackNode5, feedbackNode + "5"},
		{&s.FeedbackNode6, feedbackNode + "6"},
	}
}

// initDefaultSettings creates the settings row with the test bench node IDs.
// On an existing database it fills only node fields that are empty or still
// hold an old placeholder (ns=2;s=testbench/...); node IDs entered in
// Settings are never overwritten.
func initDefaultSettings(db *gorm.DB) {
	var s models.Settings
	if err := db.First(&s, 1).Error; err != nil {
		s = models.Settings{
			ID:                  1,
			OpcUaAddress:        "opc.tcp://127.0.0.1:4840",
			OpcUaSecurityPolicy: "None",
			OpcUaSecurityMode:   "None",
		}
		for _, n := range defaultNodes(&s) {
			*n.field = n.value
		}
		db.Create(&s)
		return
	}

	filled := 0
	for _, n := range defaultNodes(&s) {
		if *n.field == "" || strings.HasPrefix(*n.field, oldPlaceholder) {
			*n.field = n.value
			filled++
		}
	}
	if filled > 0 {
		if err := db.Save(&s).Error; err != nil {
			log.Printf("Could not fill default node IDs: %v", err)
			return
		}
		log.Printf("Filled %d empty or placeholder node IDs with the test bench defaults.", filled)
	}
}

func SeedUsers(db *gorm.DB) {
	adminPassword := os.Getenv("ADMIN_PASSWORD")
	operatorPassword := os.Getenv("OPERATOR_PASSWORD")

	if adminPassword == "" {
		adminPassword = "adminpassword"
	}
	if operatorPassword == "" {
		operatorPassword = "operatorpassword"
	}

	seedUser(db, "admin", adminPassword, "admin")
	seedUser(db, "operator", operatorPassword, "operator")
}

func seedUser(db *gorm.DB, username, plainPassword, role string) {
	var existing models.User
	if err := db.Where("username = ?", username).First(&existing).Error; err == nil {
		return
	}

	hashed, err := utils.HashPassword(plainPassword)
	if err != nil {
		return
	}

	newUser := models.User{
		Username: username,
		Password: hashed,
		Role:     role,
	}
	db.Create(&newUser)
}