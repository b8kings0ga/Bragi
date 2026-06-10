package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"os"
	"strings"
	"time"
)

const defaultASRModel = "whisper-large-v3-turbo"
const defaultJSONModel = "llama-3.3-70b-versatile"

const baseASRPrompt = "Transcribe the skydiving spoken log in the original detected language. Do not translate. Preserve numbers, altitude, canopy size, aircraft, exit order, maneuvers, weather, landing details, and safety notes. Remove filler words and hesitations such as um, uh, like, 就是, 然后, 那个, 嗯, 呃 when they do not carry factual meaning. Use punctuation."

const baseJSONPrompt = "You convert a spoken skydiving log transcript into strict JSON. Return JSON only, no markdown. Use the provided template shape exactly. The top-level object must be jump_log; do not wrap it in template, result, output, or data. Fill unknown string fields with an empty string, unknown arrays with [], and unknown numbers with null. Do not invent facts. Keep the transcript in raw_transcript. Altitude fields are feet by default. Do not convert feet to meters and do not convert meters to feet; only fill a numeric altitude when the transcript states it or the unit is clearly implied by the current skydiving context. Correct obvious ASR formatting errors only when the skydiving context is clear: D231跳 or D 231跳 means jump_number 231, and canopy phrases like Sabre 3 150 or Sabre3 150 mean canopy model Sabre 3 and size_sqft 150, not 3150. Parse discipline, formation, role, and plan keywords into discipline_labels as short labels. Use multiple labels when useful, for example: belly, 2-way, 3-way, 4-way, formation, tracking, angle, freefly, sitfly, head-down, wingsuit, canopy, hop-and-pop, coach, student, AFF, fun-jump, currency. Do not put people's names or participants into discipline_labels. Phrases like with Lao Wang or 和老王飞 should go into notes, not labels. Keep jump_type as a compact display string if present. Put facts that do not fit a structured field into notes after removing filler words and hesitation phrases. Do not put filler-only content into notes."

var template = map[string]any{
	"jump_log": map[string]any{
		"date":                   "",
		"location":               "",
		"dropzone":               "",
		"jump_number":            nil,
		"aircraft":               "",
		"exit_altitude_ft":       nil,
		"deployment_altitude_ft": nil,
		"freefall_time_seconds":  nil,
		"canopy": map[string]any{
			"model":     "",
			"size_sqft": nil,
			"opening":   "",
		},
		"jump_type":         "",
		"discipline_labels": []any{},
		"participants":      []any{},
		"weather": map[string]any{
			"wind":        "",
			"clouds":      "",
			"temperature": "",
			"visibility":  "",
		},
		"plan":           "",
		"execution":      "",
		"landing":        map[string]any{"area": "", "pattern": "", "quality": ""},
		"notes":          "",
		"issues":         []any{},
		"lessons":        []any{},
		"raw_transcript": "",
	},
}

type server struct {
	apiKey    string
	asrModel  string
	jsonModel string
	client    *http.Client
}

type transcribeResponse struct {
	Transcript       string            `json:"transcript"`
	DetectedLanguage string            `json:"detected_language"`
	JumpLog          map[string]any    `json:"jump_log"`
	Backends         map[string]string `json:"backends"`
}

func main() {
	addr := flag.String("addr", ":8080", "listen address")
	asrModel := flag.String("asr-model", env("GROQ_ASR_MODEL", defaultASRModel), "Groq ASR model")
	jsonModel := flag.String("json-model", env("GROQ_JSON_MODEL", defaultJSONModel), "Groq JSON model")
	flag.Parse()

	s := &server{
		apiKey:    os.Getenv("GROQ_API_KEY"),
		asrModel:  *asrModel,
		jsonModel: *jsonModel,
		client:    &http.Client{Timeout: 45 * time.Second},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/health", s.withCORS(s.health))
	mux.HandleFunc("/transcribe/skydive", s.withCORS(s.transcribeSkydive))
	log.Printf("voice memo service listening on %s", *addr)
	if err := http.ListenAndServe(*addr, mux); err != nil {
		log.Fatal(err)
	}
}

func (s *server) withCORS(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "content-type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next(w, r)
	}
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                 true,
		"groq_configured":    s.apiKey != "",
		"stores_audio":       false,
		"stores_transcripts": false,
	})
}

func (s *server) transcribeSkydive(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if s.apiKey == "" {
		writeError(w, http.StatusServiceUnavailable, "voice memo service is missing GROQ_API_KEY")
		return
	}
	if err := r.ParseMultipartForm(25 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "invalid multipart form")
		return
	}
	file, header, err := r.FormFile("audio")
	if err != nil {
		writeError(w, http.StatusBadRequest, "audio file is required")
		return
	}
	defer file.Close()
	audio, err := io.ReadAll(io.LimitReader(file, 25<<20))
	if err != nil {
		writeError(w, http.StatusBadRequest, "unable to read audio")
		return
	}
	if len(audio) == 0 {
		writeError(w, http.StatusBadRequest, "audio file is empty")
		return
	}
	uiLanguage := normalizeUILanguage(r.FormValue("ui_language"))
	started := time.Now()
	contentType := header.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	log.Printf("voice memo request filename=%q content_type=%q bytes=%d", header.Filename, contentType, len(audio))

	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	transcript, language, err := s.transcribeGroq(ctx, header.Filename, contentType, audio, uiLanguage)
	if err != nil {
		log.Printf("voice memo ASR failed after %s: %v", time.Since(started).Round(time.Millisecond), err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	log.Printf("voice memo ASR complete language=%s chars=%d elapsed=%s", language, len(transcript), time.Since(started).Round(time.Millisecond))
	jumpLog, err := s.toJumpLog(ctx, transcript, uiLanguage)
	if err != nil {
		log.Printf("voice memo JSON failed after %s: %v", time.Since(started).Round(time.Millisecond), err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	log.Printf("voice memo complete elapsed=%s", time.Since(started).Round(time.Millisecond))
	writeJSON(w, http.StatusOK, transcribeResponse{
		Transcript:       transcript,
		DetectedLanguage: language,
		JumpLog:          jumpLog,
		Backends: map[string]string{
			"asr":  "groq:" + s.asrModel,
			"json": "groq:" + s.jsonModel,
		},
	})
}

func (s *server) transcribeGroq(ctx context.Context, filename, contentType string, audio []byte, uiLanguage string) (string, string, error) {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	_ = writer.WriteField("model", s.asrModel)
	_ = writer.WriteField("response_format", "verbose_json")
	_ = writer.WriteField("prompt", buildASRPrompt(uiLanguage))
	if strings.TrimSpace(filename) == "" {
		filename = "skydive-memo.wav"
	}
	if strings.TrimSpace(contentType) == "" || contentType == "application/octet-stream" {
		contentType = "audio/wav"
	}
	partHeader := make(textproto.MIMEHeader)
	partHeader.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename="%s"`, escapeQuotes(filename)))
	partHeader.Set("Content-Type", contentType)
	part, err := writer.CreatePart(partHeader)
	if err != nil {
		return "", "", err
	}
	if _, err := part.Write(audio); err != nil {
		return "", "", err
	}
	if err := writer.Close(); err != nil {
		return "", "", err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.groq.com/openai/v1/audio/transcriptions", &body)
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Authorization", "Bearer "+s.apiKey)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Accept", "application/json")
	if contentType != "" {
		req.Header.Set("X-DiveHubs-Audio-Type", contentType)
	}
	res, err := s.client.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("Groq ASR failed: %w", err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", "", fmt.Errorf("Groq ASR returned %d: %s", res.StatusCode, string(data))
	}
	var payload map[string]any
	if err := json.Unmarshal(data, &payload); err != nil {
		return "", "", fmt.Errorf("Groq ASR returned invalid JSON")
	}
	transcript, _ := payload["text"].(string)
	if strings.TrimSpace(transcript) == "" {
		return "", "", errors.New("Groq ASR returned no transcript")
	}
	language, _ := payload["language"].(string)
	if strings.TrimSpace(language) == "" {
		language = "unknown"
	}
	return strings.TrimSpace(transcript), strings.TrimSpace(language), nil
}

func (s *server) toJumpLog(ctx context.Context, transcript string, uiLanguage string) (map[string]any, error) {
	userContent, err := json.Marshal(map[string]any{
		"template":    template,
		"transcript":  transcript,
		"terminology": terminology(uiLanguage),
		"ui_language": uiLanguage,
	})
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(map[string]any{
		"model": s.jsonModel,
		"messages": []map[string]any{
			{"role": "system", "content": buildJSONPrompt(uiLanguage)},
			{"role": "user", "content": string(userContent)},
		},
		"response_format": map[string]string{"type": "json_object"},
		"temperature":     0,
		"stream":          false,
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.groq.com/openai/v1/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+s.apiKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	res, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("Groq JSON failed: %w", err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("Groq JSON returned %d: %s", res.StatusCode, string(data))
	}
	var payload struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return nil, fmt.Errorf("Groq JSON returned invalid JSON")
	}
	if len(payload.Choices) == 0 || strings.TrimSpace(payload.Choices[0].Message.Content) == "" {
		return nil, errors.New("Groq JSON returned no content")
	}
	var generated map[string]any
	if err := json.Unmarshal([]byte(payload.Choices[0].Message.Content), &generated); err != nil {
		return nil, fmt.Errorf("Groq JSON content was not strict JSON")
	}
	if jumpLog, ok := generated["jump_log"].(map[string]any); ok {
		return jumpLog, nil
	}
	if wrapped, ok := generated["template"].(map[string]any); ok {
		if jumpLog, ok := wrapped["jump_log"].(map[string]any); ok {
			return jumpLog, nil
		}
	}
	if wrapped, ok := generated["output"].(map[string]any); ok {
		if jumpLog, ok := wrapped["jump_log"].(map[string]any); ok {
			return jumpLog, nil
		}
	}
	return nil, errors.New("Groq JSON did not include jump_log")
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func env(key, fallback string) string {
	if value := os.Getenv(key); strings.TrimSpace(value) != "" {
		return value
	}
	return fallback
}

func escapeQuotes(value string) string {
	return strings.NewReplacer("\\", "\\\\", `"`, "\\\"").Replace(value)
}

func normalizeUILanguage(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "zh", "zh-cn", "zh_hans", "cn":
		return "zh"
	default:
		return "en"
	}
}

func buildASRPrompt(uiLanguage string) string {
	if uiLanguage == "zh" {
		return baseASRPrompt + " Key Chinese skydiving terms: 跳伞, DZ, 跳号, 出舱高度, 开伞高度, 自由落体, 伞, 科目, 2-way, 3-way, 造型, 跟飞, 平飞, 追踪, 自由飞, 翼装, 落地. Preserve ft/英尺 numbers."
	}
	return baseASRPrompt + " Key skydiving terms: DZ, jump number, exit altitude, deployment altitude, freefall, canopy, discipline, 2-way, 3-way, formation, tracking, angle, freefly, wingsuit, landing. Preserve ft numbers."
}

func buildJSONPrompt(uiLanguage string) string {
	return baseJSONPrompt + " " + terminologyText(uiLanguage)
}

func terminology(uiLanguage string) map[string]any {
	if uiLanguage == "zh" {
		return map[string]any{
			"activity":               []string{"跳伞", "跳", "伞降"},
			"dropzone":               []string{"DZ", "跳伞基地", "伞场", "基地"},
			"jump_number":            []string{"第几跳", "跳号", "第 N 跳", "总第 N 跳"},
			"aircraft":               []string{"飞机", "机型", "大篷车", "Caravan", "Twin Otter", "Skyvan"},
			"exit_altitude_ft":       []string{"离机高度", "出舱高度", "出机高度", "高度", "英尺", "尺"},
			"deployment_altitude_ft": []string{"开伞高度", "开伞", "拉伞高度", "部署高度", "英尺", "尺"},
			"freefall_time_seconds":  []string{"自由落体", "自由落体时间", "秒"},
			"canopy":                 []string{"伞", "主伞", "伞具", "伞型", "尺码", "平方英尺"},
			"discipline_labels":      []string{"科目", "标签", "belly", "2-way", "3-way", "4-way", "formation", "造型", "平飞", "tracking", "追踪", "angle", "跟飞", "freefly", "自由飞", "sitfly", "head-down", "wingsuit", "翼装", "canopy", "伞控", "hop-and-pop", "coach", "教练", "student", "学生", "AFF", "fun-jump", "currency", "复训"},
			"landing":                []string{"落地", "进场", "着陆", "正常落地"},
			"notes":                  []string{"备注", "问题", "安全问题", "天气", "风", "动作", "复盘"},
		}
	}
	return map[string]any{
		"activity":               []string{"skydive", "jump"},
		"dropzone":               []string{"DZ", "dropzone", "drop zone"},
		"jump_number":            []string{"jump number", "jump #", "number"},
		"aircraft":               []string{"aircraft", "plane", "Caravan", "Twin Otter", "Skyvan"},
		"exit_altitude_ft":       []string{"exit altitude", "exit", "out the door", "feet", "ft"},
		"deployment_altitude_ft": []string{"deployment altitude", "pull altitude", "opening altitude", "feet", "ft"},
		"freefall_time_seconds":  []string{"freefall", "freefall time", "seconds"},
		"canopy":                 []string{"canopy", "main", "wing", "size", "square feet"},
		"discipline_labels":      []string{"discipline", "labels", "belly", "2-way", "3-way", "4-way", "formation", "tracking", "angle", "freefly", "sitfly", "head-down", "wingsuit", "canopy", "hop-and-pop", "coach", "student", "AFF", "fun-jump", "currency"},
		"landing":                []string{"landing", "pattern", "final"},
		"notes":                  []string{"notes", "issue", "safety", "weather", "wind", "debrief"},
	}
}

func terminologyText(uiLanguage string) string {
	data, err := json.Marshal(terminology(uiLanguage))
	if err != nil {
		return ""
	}
	return "Use this UI terminology map to interpret synonyms without translating final raw_transcript: " + string(data)
}
