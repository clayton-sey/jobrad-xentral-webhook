const DEFAULT_URL = "https://jobrad-xentral-webhook-production.up.railway.app";
const $ = (id) => document.getElementById(id);

async function loadDefaults() {
  const local = await fetch(chrome.runtime.getURL("config.local.json")).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const stored = await chrome.storage.local.get(["serverUrl", "apiKey", "jobradClientId", "jobradClientSecret"]);
  $("serverUrl").value = stored.serverUrl || local.serverUrl || DEFAULT_URL;
  $("apiKey").value = stored.apiKey || local.apiKey || "";
  $("jobradClientId").value = stored.jobradClientId || local.jobradClientId || "";
  $("jobradClientSecret").value = stored.jobradClientSecret || local.jobradClientSecret || "";
}
loadDefaults();

$("save").addEventListener("click", async () => {
  const serverUrl = $("serverUrl").value.trim();
  const apiKey = $("apiKey").value.trim();
  const jobradClientId = $("jobradClientId").value.trim();
  const jobradClientSecret = $("jobradClientSecret").value.trim();
  if (!/^https?:\/\//.test(serverUrl)) {
    $("status").textContent = "Bitte eine gültige URL eingeben.";
    return;
  }
  await chrome.storage.local.set({ serverUrl, apiKey, jobradClientId, jobradClientSecret });
  $("status").textContent = "Gespeichert.";
});
