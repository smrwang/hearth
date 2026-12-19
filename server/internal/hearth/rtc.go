package hearth

import (
	"encoding/json"
	"net/http"
)

type rtcConfigResponse struct {
	IceServers []json.RawMessage `json:"iceServers"`
}

func (s *Server) handleRTCConfig(w http.ResponseWriter, r *http.Request) {
	var servers []json.RawMessage
	if err := json.Unmarshal(s.cfg.ICEServers, &servers); err != nil {
		s.fail(w, r, err)
		return
	}
	if servers == nil {
		servers = []json.RawMessage{}
	}
	writeJSON(w, http.StatusOK, rtcConfigResponse{IceServers: servers})
}
