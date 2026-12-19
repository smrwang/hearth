package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"hearth/server/internal/hearth"
)

func env(name, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return fallback
}

func main() {
	cfg := hearth.Config{
		Addr:          env("HEARTH_ADDR", ":8080"),
		DBPath:        env("HEARTH_DB", "./hearth.db"),
		DataDir:       env("HEARTH_DATA", "./data"),
		PublicURL:     strings.TrimSpace(os.Getenv("HEARTH_URL")),
		AdminUser:     env("HEARTH_ADMIN_USER", "admin"),
		AdminPassword: env("HEARTH_ADMIN_PASSWORD", "admin12345"),
		Version:       env("HEARTH_VERSION", "0.1.0"),
		SMTPHost:      strings.TrimSpace(os.Getenv("HEARTH_SMTP_HOST")),
		SMTPPort:      env("HEARTH_SMTP_PORT", "465"),
		SMTPUser:      strings.TrimSpace(os.Getenv("HEARTH_SMTP_USER")),
		SMTPPassword:  os.Getenv("HEARTH_SMTP_PASSWORD"),
		SMTPFrom:      strings.TrimSpace(os.Getenv("HEARTH_SMTP_FROM")),
		SMTPTLS:       strings.TrimSpace(os.Getenv("HEARTH_SMTP_TLS")),
	}
	if raw := strings.TrimSpace(os.Getenv("HEARTH_ICE_SERVERS")); raw != "" {
		if !json.Valid([]byte(raw)) {
			log.Fatalf("HEARTH_ICE_SERVERS is not valid JSON")
		}
		cfg.ICEServers = json.RawMessage(raw)
	}
	srv, err := hearth.New(cfg)
	if err != nil {
		log.Fatalf("hearth: %v", err)
	}
	defer srv.Close()

	httpServer := &http.Server{
		Addr:              cfg.Addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		log.Printf("hearth %s listening on %s", cfg.Version, cfg.Addr)
		errCh <- httpServer.ListenAndServe()
	}()
	select {
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutdownCtx)
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("hearth: %v", err)
		}
	}
}
