package hearth

import (
	"database/sql"
	"errors"
	"net/http"
)

// OnboardingState describes the one-time, instance-level setup wizard. It is
// completed by the platform administrator right after the server is deployed
// and is never shown to other accounts or again after completion.
type OnboardingState struct {
	Completed   bool   `json:"completed"`
	CompletedAt string `json:"completedAt,omitempty"`
}

func (s *Server) getOnboardingState() (OnboardingState, error) {
	var completedAt string
	err := s.db.QueryRow(`SELECT setup_completed_at FROM instance_settings WHERE id = 1`).Scan(&completedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return OnboardingState{}, notFound("instance_not_found", "站点尚未初始化")
	}
	if err != nil {
		return OnboardingState{}, err
	}
	return OnboardingState{Completed: completedAt != "", CompletedAt: completedAt}, nil
}

func (s *Server) handleGetOnboarding(w http.ResponseWriter, r *http.Request) {
	state, err := s.getOnboardingState()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (s *Server) handleUpdateOnboarding(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Completed *bool `json:"completed"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.Completed == nil {
		s.fail(w, r, badRequest("missing_completed", "completed 为必填字段"))
		return
	}
	state, err := s.getOnboardingState()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if !*req.Completed {
		if state.Completed {
			s.fail(w, r, badRequest("setup_locked", "服务器初始化已完成，不能重新开启新手向导"))
			return
		}
		writeJSON(w, http.StatusOK, state)
		return
	}
	if !state.Completed {
		now := nowString()
		if _, err := s.db.Exec(`UPDATE instance_settings SET setup_completed_at = ? WHERE id = 1 AND setup_completed_at = ''`, now); err != nil {
			s.fail(w, r, err)
			return
		}
		state, err = s.getOnboardingState()
		if err != nil {
			s.fail(w, r, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, state)
}
