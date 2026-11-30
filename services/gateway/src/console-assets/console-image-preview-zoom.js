// 浏览器原生滚动负责平移；缩放只改变同一张图的布局尺寸，不重新读取或解码文件。
export function createPreviewZoom(body, onModeChange) {
  const view = body.ownerDocument.defaultView;
  let image = null;
  let frame = 0;
  let distance = 0;
  let point = null;

  function cancelWheel() {
    if (frame) view.cancelAnimationFrame(frame);
    frame = 0; distance = 0; point = null;
  }

  function fit() {
    image?.style.removeProperty("width");
    image?.classList.remove("is-actual-size");
    body.scrollTo(0, 0);
    onModeChange(false);
  }

  function resizeAt(width, x, y) {
    const before = image.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (x - before.left) / before.width));
    const v = Math.max(0, Math.min(1, (y - before.top) / before.height));
    const previouslyZoomed = image.classList.contains("is-actual-size");
    image.classList.add("is-actual-size");
    image.style.width = `${width}px`;
    const after = image.getBoundingClientRect();
    // 放大后让鼠标下面的原图坐标留在原处；抵达图片边界时由浏览器夹紧。
    body.scrollLeft += after.left + u * after.width - x;
    body.scrollTop += after.top + v * after.height - y;
    if (!previouslyZoomed) onModeChange(true);
  }

  body.addEventListener("wheel", (event) => {
    if (!image?.naturalWidth || !event.deltaY) return;
    event.preventDefault();
    event.stopPropagation();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? body.clientHeight : 1;
    distance += event.deltaY * unit;
    point = { x: event.clientX, y: event.clientY };
    if (frame) return;
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      const { x, y } = point;
      const factor = Math.exp(-Math.max(-1200, Math.min(1200, distance)) * 0.002);
      distance = 0; point = null;
      const natural = image.naturalWidth;
      const minimum = Math.min(natural, body.offsetWidth, body.offsetHeight * natural / image.naturalHeight);
      const maximum = Math.max(natural, Math.min(16384, minimum * 16, natural * 8));
      const current = image.getBoundingClientRect().width;
      const next = Math.max(minimum, Math.min(maximum, current * factor));
      if (next <= minimum + 0.1) fit();
      else if (Math.abs(next - current) > 0.1) resizeAt(next, x, y);
    });
  }, { passive: false });

  return {
    attach(next) {
      cancelWheel();
      image = next;
      fit();
    },
    toggle(event) {
      cancelWheel();
      if (!image?.naturalWidth) return;
      if (image.classList.contains("is-actual-size")) return fit();
      const rect = body.getBoundingClientRect();
      resizeAt(image.naturalWidth, event?.clientX ?? rect.left + rect.width / 2,
        event?.clientY ?? rect.top + rect.height / 2);
    },
  };
}
