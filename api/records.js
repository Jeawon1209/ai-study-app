const RECORD_COLUMNS =
  "id,subject,question,choices,answer,explanation,created_at";

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

// 과목명은 앞뒤 공백을 지우고 연속된 공백을 하나로 합쳐 같은 과목이 중복되지 않게 한다.
function normalizeSubject(value) {
  return value.trim().replace(/\s+/g, " ");
}

function validateQuestions(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body.subject !== "string" ||
    !normalizeSubject(body.subject) ||
    !Array.isArray(body.questions) ||
    body.questions.length < 3 ||
    body.questions.length > 5
  ) {
    return null;
  }

  const rows = [];
  for (const question of body.questions) {
    if (
      !question ||
      typeof question !== "object" ||
      typeof question.question !== "string" ||
      !question.question.trim() ||
      !Array.isArray(question.choices) ||
      question.choices.length !== 4 ||
      !question.choices.every(
        (choice) => typeof choice === "string" && choice.trim()
      ) ||
      typeof question.answer !== "string" ||
      !question.choices.includes(question.answer) ||
      typeof question.explanation !== "string" ||
      !question.explanation.trim()
    ) {
      return null;
    }

    rows.push({
      subject: normalizeSubject(body.subject),
      question: question.question.trim(),
      choices: question.choices.map((choice) => choice.trim()),
      answer: question.answer.trim(),
      explanation: question.explanation.trim(),
    });
  }

  return rows;
}

function getSupabaseEndpoint() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return null;
  }

  try {
    const endpoint = new URL("/rest/v1/study_items", supabaseUrl);
    if (
      endpoint.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
    ) {
      return null;
    }
    return { endpoint, supabaseKey };
  } catch {
    return null;
  }
}

async function sendSupabaseRequest(config, endpoint, options = {}) {
  const headers = {
    apikey: config.supabaseKey,
    Authorization: `Bearer ${config.supabaseKey}`,
    Accept: "application/json",
    ...options.headers,
  };
  return fetch(endpoint, { ...options, headers });
}

async function readSupabaseRows(response) {
  const rows = await response.json();
  if (!Array.isArray(rows)) {
    throw new Error("Supabase returned an invalid records response");
  }
  return rows;
}

function getSubjects(rows) {
  const subjects = rows
    .map((row) => normalizeSubject(row.subject || ""))
    .filter(Boolean);
  return [...new Set(subjects)].sort((a, b) => a.localeCompare(b, "ko"));
}

module.exports = async function records(req, res) {
  if (!["GET", "POST", "DELETE"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST, DELETE");
    return sendJson(res, 405, {
      success: false,
      error: "GET, POST, DELETE 요청만 사용할 수 있습니다.",
    });
  }

  const config = getSupabaseEndpoint();
  if (!config) {
    return sendJson(res, 500, {
      success: false,
      error: "학습 기록 저장소 설정을 확인해 주세요.",
    });
  }

  const endpoint = config.endpoint;
  try {
    if (req.method === "POST") {
      const rows = validateQuestions(req.body);
      if (!rows) {
        return sendJson(res, 400, {
          success: false,
          error: "과목과 올바른 문항 3~5개를 확인해 주세요.",
        });
      }

      const response = await sendSupabaseRequest(config, endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(rows),
      });
      if (!response.ok) {
        console.error("Saving study records failed with HTTP", response.status);
        return sendJson(res, 502, {
          success: false,
          error: "기록 저장에 실패했어요. 설정을 확인한 뒤 다시 시도해 주세요.",
        });
      }

      const records = await readSupabaseRows(response);
      if (records.length !== rows.length) {
        console.error("Supabase saved an unexpected number of study records");
        return sendJson(res, 502, {
          success: false,
          error: "저장된 문항을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.",
        });
      }
      return sendJson(res, 201, { success: true, records });
    }

    const requestUrl = new URL(req.url, "http://localhost");
    if (req.method === "GET") {
      const query = new URLSearchParams({
        select: RECORD_COLUMNS,
        order: "created_at.desc,id.asc",
      });
      const subject = requestUrl.searchParams.get("subject");
      if (subject && normalizeSubject(subject)) {
        query.set("subject", `eq.${normalizeSubject(subject)}`);
      }

      const response = await sendSupabaseRequest(
        config,
        `${endpoint}?${query.toString()}`
      );
      if (!response.ok) {
        console.error("Loading study records failed with HTTP", response.status);
        return sendJson(res, 502, {
          success: false,
          error: "학습 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
        });
      }

      const records = await readSupabaseRows(response);
      return sendJson(res, 200, {
        success: true,
        records,
        subjects: getSubjects(records),
      });
    }

    const id = requestUrl.searchParams.get("id");
    if (!id || !/^[1-9]\d*$/.test(id)) {
      return sendJson(res, 400, {
        success: false,
        error: "삭제할 문항을 확인해 주세요.",
      });
    }

    const deleteUrl = new URL(endpoint);
    deleteUrl.searchParams.set("id", `eq.${id}`);
    deleteUrl.searchParams.set("select", "id");
    const response = await sendSupabaseRequest(config, deleteUrl, {
      method: "DELETE",
      headers: { Prefer: "return=representation" },
    });
    if (!response.ok) {
      console.error("Deleting study record failed with HTTP", response.status);
      return sendJson(res, 502, {
        success: false,
        error: "문항 삭제에 실패했어요. 잠시 후 다시 시도해 주세요.",
      });
    }

    const deletedRecords = await readSupabaseRows(response);
    if (deletedRecords.length === 0) {
      return sendJson(res, 404, {
        success: false,
        error: "삭제할 문항을 찾지 못했어요.",
      });
    }
    return sendJson(res, 200, { success: true, id });
  } catch (error) {
    console.error("Study records request failed:", error.message);
    return sendJson(res, 502, {
      success: false,
      error: "학습 기록 처리에 실패했어요. 잠시 후 다시 시도해 주세요.",
    });
  }
};
