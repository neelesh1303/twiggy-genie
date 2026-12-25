export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
export const $ = (sel, root = document) => root.querySelector(sel);

export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw Object.assign(new Error(data.error?.message ?? 'Twiggy is not reachable. Try again.'), {
      status: res.status,
    });
  return data;
}
export const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
export const vegMark = (type) =>
  el('span', {
    class: `mark ${type}`,
    title: { veg: 'Vegetarian', egg: 'Contains egg', nonveg: 'Non-vegetarian' }[type],
  });
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const chillies = (n) =>
  el(
    'span',
    { class: 'chillies', role: 'img', 'aria-label': `Spice ${n} of 5` },
    [1, 2, 3, 4, 5].map((i) => el('i', { class: i <= n ? 'on' : '' })),
  );

export function countTo(node, from, to) {
  if (calm() || from === to || document.hidden) {
    node.textContent = rupees(to);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / 450);
    node.textContent = rupees(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
export function confetti() {
  if (calm()) return;
  const colours = ['#ffd23f', '#d9482b', '#2f9e55', '#d6336c', '#2b6cb0'];
  for (let i = 0; i < 60; i++) {
    const bit = el('i', { class: 'confetti' });
    bit.style.background = colours[i % colours.length];
    bit.style.left = `${35 + Math.random() * 30}vw`;
    document.body.append(bit);
    bit.animate(
      [
        { transform: 'translate(0, 0)', opacity: 1 },
        {
          transform: `translate(${(Math.random() - 0.5) * 70}vw, ${-30 - Math.random() * 45}vh) rotate(${Math.random() * 500}deg)`,
          opacity: 1,
          offset: 0.4,
          easing: 'ease-in',
        },
        { transform: `translate(${(Math.random() - 0.5) * 90}vw, 30vh) rotate(${Math.random() * 900}deg)`, opacity: 0 },
      ],
      { duration: 1800 + Math.random() * 900, easing: 'cubic-bezier(.1,.8,.3,1)' },
    ).onfinish = () => bit.remove();
  }
}
