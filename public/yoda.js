/*
 * Yoda animado: a cabeça gira/inclina e os olhos (pupilas) seguem o cursor.
 * O elemento tem pointer-events:none (ver styles.css, seção 6), então nunca atrapalha cliques.
 * Com prefers-reduced-motion ou em telas de toque ele fica parado, olhando para frente.
 */
(() => {
  const el = document.getElementById("yoda-mascot");
  if (!el) return;
  const still = () => matchMedia("(prefers-reduced-motion: reduce), (hover: none), (pointer: coarse)").matches;
  const eyes = el.querySelectorAll(".ym-eye");
  let raf = 0, nx = 0, ny = 0;

  const apply = () => { raf = 0; el.style.setProperty("--hx", nx.toFixed(3)); el.style.setProperty("--hy", ny.toFixed(3)); };
  const aim = (cx, cy) => {
    const r = el.getBoundingClientRect();
    const dx = cx - (r.left + r.width / 2), dy = cy - (r.top + r.height * 0.4);
    const reach = Math.max(innerWidth, innerHeight) * 0.35;
    const k = Math.min(1, Math.hypot(dx, dy) / reach) / (Math.hypot(dx, dy) || 1);
    nx = dx * k; ny = dy * k;
    if (!raf) raf = requestAnimationFrame(apply);
  };
  const center = () => { nx = 0; ny = 0; if (!raf) raf = requestAnimationFrame(apply); };

  if (!still()) {
    window.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") aim(e.clientX, e.clientY); }, { passive: true });
    document.documentElement.addEventListener("mouseleave", center);
    // Piscadas ocasionais.
    const blink = () => {
      eyes.forEach((g) => g.classList.add("blink"));
      setTimeout(() => eyes.forEach((g) => g.classList.remove("blink")), 140);
      setTimeout(blink, 2500 + Math.random() * 3500);
    };
    setTimeout(blink, 2000);
  }
})();