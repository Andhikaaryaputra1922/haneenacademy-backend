import dotenv from "dotenv";

dotenv.config();

export async function generateQuestions(prompt: string, context?: { title?: string; description?: string; existingQuestions?: string[] }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set in environment variables");
  }

  const contextInfo = context 
    ? `
Context:
- Quiz Title: ${context.title || "N/A"}
- Quiz Description: ${context.description || "N/A"}
- Existing Questions: ${context.existingQuestions?.length ? context.existingQuestions.join(", ") : "None"}
` : "";

  const systemPrompt = `
You are an expert educator. Generate a set of quiz questions based on the user's prompt and the provided context.
${contextInfo}

Rules:
1. Do NOT generate questions that are already in the "Existing Questions" list.
2. Ensure the questions are relevant to the Quiz Title and Description if provided.
3. The output must be a valid JSON array of objects.
4. Each object must have:
   - question: (string) The question text.
   - type: (string) Either "MULTIPLE_CHOICE" or "TEXT".
   - points: (number) Default to 1.
   - correctAnswer: (string) The correct answer text. For MULTIPLE_CHOICE, it must match one of the options exactly.
   - optionsJson: (array of strings) Only for MULTIPLE_CHOICE. Provide at least 4 options.

Example format:
[
  {
    "question": "What is the capital of France?",
    "type": "MULTIPLE_CHOICE",
    "points": 1,
    "correctAnswer": "Paris",
    "optionsJson": ["Paris", "London", "Berlin", "Madrid"]
  }
]

User Prompt: ${prompt}
`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${apiKey}`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [{ text: systemPrompt }],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(`Gemini API error: ${response.status} ${JSON.stringify(errorData)}`);
  }

  const data = await response.json() as any;
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!text) {
    throw new Error("Empty response from Gemini API");
  }

  // Clean up the response (sometimes AI wraps JSON in backticks)
  const jsonMatch = text.match(/\[[\s\S]*\]/);
  if (jsonMatch) {
    return JSON.parse(jsonMatch[0]);
  }

  throw new Error("Failed to parse AI response as JSON: " + text);
}
