// Labels and Luminous Symbols from Gemini's signed-in Task suggestion rows.
export const taskSuggestions = [
  { label: "Flag duplicate charges in my inbox", icon: 'query_stats' },
  { label: "Plan my long-term investments", icon: 'finance_mode' },
  { label: "Set up a simple workout tracker", icon: 'attach_file' },
  { label: "Check auto-pays for odd charges", icon: 'query_stats' },
  { label: "Fix a slow laptop step by step", icon: 'build' },
  { label: "Find duplicate paid subscriptions", icon: 'finance_mode' },
  { label: "Practice SQL with my own data", icon: 'query_stats' },
  { label: "Make a watchlist from friends' recs", icon: 'query_stats' },
  { label: "Fix slow Wi-Fi step by step", icon: 'build' },
  { label: "Build a chatbot to learn AI basics", icon: 'dynamic_view' },
  { label: "Add music lessons to my calendar", icon: 'attach_file' },
].map(suggestion => ({ ...suggestion, prompt: suggestion.label }));
