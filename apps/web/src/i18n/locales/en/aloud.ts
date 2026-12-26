/** A document that is read aloud. */
const aloud = {
  "aloud.title": "Read aloud",
  "aloud.opening": "Getting the words…",
  "aloud.play": "Go on",
  "aloud.pause": "Pause",
  "aloud.before": "Sentence before",
  "aloud.after": "Next sentence",
  "aloud.at": "{n} of {total}",
  "aloud.onPage": "On page {page}",
  "aloud.speed": "Speed",
  "aloud.voice": "Voice",
  "aloud.voices.own": "On this device",
  "aloud.voices.web": "From the internet (sends the words there)",
  "aloud.close": "Stop reading aloud",
  "aloud.noText": "There are no words here to read.",
  "aloud.noVoice": "This device has no voice for this language: {language}. You can add one in its settings.",
  "aloud.noVoice.web": "You can choose one from the internet. The words are then sent there.",
  "aloud.failed": "The voice did not start. Try another one.",
} as const;

export type AloudKey = keyof typeof aloud;
export default aloud as Record<AloudKey, string>;
