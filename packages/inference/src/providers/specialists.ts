/** First-class OpenAI-compatible specialist providers. */

import { chatCompatProvider } from "./chat-compat.ts";

export const groqProvider = chatCompatProvider("groq");
export const deepseekProvider = chatCompatProvider("deepseek");
export const cerebrasProvider = chatCompatProvider("cerebras");
export const togetherProvider = chatCompatProvider("together");
export const fireworksProvider = chatCompatProvider("fireworks");
