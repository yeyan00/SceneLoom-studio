export async function api(url, data) {
  const response = await fetch(
    "/api" + url,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
  );
  const result = await response.json();
  if (!response.ok) { const error = new Error(result.error); error.code = result.code; throw error; }
  return result;
}
export function activity(message, level = "info", context = {}) {
  // Drain even error responses: unread bodies can retain a Chromium data
  // pipe per log entry for the lifetime of a busy editing session.
  return fetch("/api/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, level, context }),
  }).then(response => response.arrayBuffer()).catch(() => {});
}
