// esbuild serves a single module containing the hand, codecs, artwork and sounds.
const modelElement = document.getElementById("model");
const modelBytes = Number(modelElement.dataset.bytes);
const viewerRequest = new XMLHttpRequest();
viewerRequest.open("GET", "/workbench.js");
viewerRequest.responseType = "blob";
viewerRequest.onprogress = event => {
  window.showDeskTransfer(event.loaded, event.lengthComputable ? event.total + modelBytes : 0);
};
function loadingFailed() {
  document.body.classList.add("load-failed");
}
viewerRequest.onerror = loadingFailed;
viewerRequest.onload = async () => {
  if (viewerRequest.status !== 200) return loadingFailed();
  const bundle = viewerRequest.response;
  modelElement.dataset.viewerBytes = bundle.size;
  window.showDeskTransfer(bundle.size, bundle.size + modelBytes);
  const url = URL.createObjectURL(bundle);
  try {
    await import(url);
  } catch {
    loadingFailed();
  } finally {
    URL.revokeObjectURL(url);
  }
};
viewerRequest.send();
new EventSource("/esbuild").addEventListener("change", () => location.reload());
