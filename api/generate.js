const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const FAILURE_MESSAGE = "퀴즈를 생성하지 못했어요. 잠시 후 다시 시도해 주세요.";

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function validateInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "과목과 공부 내용을 입력해 주세요.";
  }

  if (
    typeof body.subject !== "string" ||
    typeof body.content !== "string" ||
    !body.subject.trim() ||
    !body.content.trim()
  ) {
    return "과목과 공부 내용을 입력해 주세요.";
  }

  if (body.content.trim().length > 1000) {
    return "공부 내용은 1,000자 이내로 입력해 주세요.";
  }

  if (
    !Number.isInteger(body.questionCount) ||
    body.questionCount < 3 ||
    body.questionCount > 5
  ) {
    return "문항 수는 3개부터 5개까지 선택해 주세요.";
  }

  return null;
}

function parseQuestions(content) {
  if (typeof content !== "string") {
    return null;
  }
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

function isValidResponse(payload, questionCount) {
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray(payload.questions) ||
    payload.questions.length !== questionCount
  ) {
    return false;
  }

  return payload.questions.every((item) => {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.question !== "string" ||
      !item.question.trim() ||
      !Array.isArray(item.choices) ||
      item.choices.length !== 4 ||
      !item.choices.every(
        (choice) => typeof choice === "string" && choice.trim()
      ) ||
      new Set(item.choices).size !== 4 ||
      typeof item.answer !== "string" ||
      !item.choices.includes(item.answer) ||
      typeof item.explanation !== "string" ||
      !item.explanation.trim()
    ) {
      return false;
    }
    return true;
  });
}

async function requestQuestions(apiKey, model, subject, content, questionCount) {
  const response = await fetch(GROQ_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "너는 한국어 시험 문제를 만드는 학생 학습 보조야. 공부 내용에서만 문항을 만들고, 반드시 JSON만 출력해.",
        },
        {
          role: "user",
          content: [
            `과목: ${subject}`,
            `공부 내용: ${content}`,
            `문항 수: ${questionCount}`,
            "",
            "정확히 다음 형태의 JSON 객체를 출력하세요.",
            '{"questions":[{"question":"문항 내용","choices":["보기 1","보기 2","보기 3","보기 4"],"answer":"보기 1","explanation":"해설"}]}',
          ].join("\n"),
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Groq API returned HTTP ${response.status}`);
  }

  const result = await response.json();
  return result?.choices?.[0]?.message?.content;
}

module.exports = async function generateQuiz(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, {
      success: false,
      error: "POST 요청만 사용할 수 있습니다.",
    });
  }

  const inputError = validateInput(req.body);
  if (inputError) {
    return sendJson(res, 400, { success: false, error: inputError });
  }

  const apiKey = process.env.GROQ_API_KEY;
  const model = process.env.GROQ_MODEL;
  if (!apiKey || !model) {
    return sendJson(res, 500, {
      success: false,
      error: "AI 퀴즈를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.",
    });
  }

  const subject = req.body.subject.trim();
  const content = req.body.content.trim();
  const questionCount = req.body.questionCount;

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const aiContent = await requestQuestions(
        apiKey,
        model,
        subject,
        content,
        questionCount
      );
      const payload = parseQuestions(aiContent);
      if (isValidResponse(payload, questionCount)) {
        return sendJson(res, 200, {
          success: true,
          questions: payload.questions,
        });
      }
    }

    return sendJson(res, 502, { success: false, error: FAILURE_MESSAGE });
  } catch (error) {
    console.error("Quiz generation failed:", error.message);
    return sendJson(res, 502, { success: false, error: FAILURE_MESSAGE });
  }
};
