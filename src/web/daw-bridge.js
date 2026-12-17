// Opens the integrated Elite Sound DAW, optionally with a song or separation job.
export function dawUrl({ songId, jobId, title } = {}) {
  const params = new URLSearchParams();
  if (jobId) params.set("job", jobId);
  if (songId) params.set("song", songId);
  if (title) params.set("title", title);
  const query = params.toString();
  return "/daw.html" + (query ? `?${query}` : "");
}

export function openDaw(options = {}) {
  const url = dawUrl(options);
  let opened = null;
  try {
    opened = window.open(url, "_blank");
  } catch {
    opened = null;
  }
  if (opened) {
    try { opened.opener = null; } catch { /* cross-origin or already closed */ }
    return;
  }
  window.location.href = url;
}
