const names: Record<string, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  deepseek: 'DeepSeek',
  groq: 'Groq',
  meta: 'Meta Llama',
  bedrock: 'Bedrock',
};
export function readerName(provider?: string) {
  return names[provider ?? 'bedrock'] ?? provider ?? 'Bedrock';
}
