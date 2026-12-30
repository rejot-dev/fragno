// Reson8 speech-to-text. Read to transcribe audio.
type Reson8CodemodeProvider = {
  /**
   * Transcribe a prerecorded audio file from the workspace with Reson8.
   * Requires `reson8.transcribe` and `upload.read`.
   * @remarks Read-only; reaches outside systems.
   */
  transcribePrerecorded(
    input: Reson8TranscribePrerecordedInput,
  ): Promise<Reson8TranscribePrerecordedOutput>;
  /**
   * A ticket that opens the `reson8.realtime.stream` WebSocket in this scope, with your permissions, as the `ticket` query parameter instead of a bearer credential: for an app's browser, which cannot send WebSocket headers. Connect within a minute; the socket stays open after the ticket expires. An app's ticket opens the socket only from its registered origins. The stream relays Reson8's realtime transcription: send audio as binary frames of raw 16-bit little-endian PCM (query `encoding=pcm_s16le`, `sample_rate`, and `channels`) and `{"type":"flush_request"}` text frames, and read Reson8's transcript messages. Backoffice records the audio's duration and its cost at Reson8's price, in euros, for the scope's owner and the allocation the ticket was asked with.
   * Requires `reson8.transcribe`.
   * @remarks Writes without overwriting or deleting.
   */
  createRealtimeTicket(): Promise<Reson8CreateRealtimeTicketOutput>;
};
declare const reson8: Reson8CodemodeProvider;

type Reson8TranscribePrerecordedInput = {
  /** Audio file in the workspace, e.g. /workspace/call.wav */
  path: string;
  /** pcm_s16le for raw PCM; auto detects containers such as WAV */
  encoding?: "auto" | "pcm_s16le";
  /** Sample rate of raw PCM audio */
  sampleRate?: number;
  /** Channel count of raw PCM audio */
  channels?: number;
  customModelId?: string;
  includeTimestamps?: boolean;
  includeWords?: boolean;
  includeConfidence?: boolean;
};
type Reson8TranscribePrerecordedOutput = {
  text: string;
  start_ms?: number;
  duration_ms?: number;
  words?: {
    text: string;
    start_ms?: number;
    duration_ms?: number;
    confidence?: number;
  }[];
};
type Reson8CreateRealtimeTicketOutput = {
  ticket: string;
  /** ISO 8601 datetime string. */
  expiresAt: string;
};
