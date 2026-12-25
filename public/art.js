const plate =
  '<ellipse cx="32" cy="50" rx="27" ry="6" fill="#0002"/><circle cx="32" cy="33" r="25.500" fill="#fff" stroke="#b9cfc2" stroke-width="1.500"/><circle cx="32" cy="33" r="20" fill="#eef3ef"/>';
const bowl = (fill, rim = '#d9482b') =>
  `<ellipse cx="32" cy="55" rx="22" ry="4" fill="#0002"/><path d="M7 30h50c0 15-10 24-25 24S7 45 7 30z" fill="${rim}"/><ellipse cx="32" cy="30" rx="25" ry="9" fill="#fff3d6"/><ellipse cx="32" cy="30" rx="21" ry="6.500" fill="${fill}"/>`;
const leaf = (x, y, r = 0) =>
  `<path transform="translate(${x} ${y}) rotate(${r})" d="M0 0c3-5 8-5 10-1-3 4-7 4-10 1z" fill="#2f9e55"/>`;

const ART = {
  rice: `${bowl('#f6b73c')}<path d="M13 29c3-14 11-18 19-18s16 4 19 18c-9 5-29 5-38 0z" fill="#ffd566"/><g fill="#e8892b"><rect x="22" y="17" width="7" height="2.500" rx="1.200"/><rect x="34" y="21" width="7" height="2.500" rx="1.200" transform="rotate(30 37 22)"/><rect x="27" y="25" width="7" height="2.500" rx="1.200" transform="rotate(-20 30 26)"/></g><circle cx="41" cy="26" r="3" fill="#a8432a"/><circle cx="20" cy="25" r="2.500" fill="#a8432a"/>${leaf(29, 13, -10)}`,
  dosa: `${plate}<path d="M9 36L46 15c5-2 9 4 5 8L17 45c-6 3-12-5-8-9z" fill="#e39a3b"/><path d="M13 37L47 18" stroke="#b86a1c" stroke-width="2" stroke-linecap="round" stroke-dasharray="5 4"/><circle cx="42" cy="42" r="7" fill="#fff"/><circle cx="42" cy="42" r="5" fill="#8fcf7a"/><circle cx="27" cy="49" r="4.500" fill="#e2572b"/>`,
  idli: `${plate}<g stroke="#e3dccb" stroke-width="1.500" fill="#fffdf5"><ellipse cx="24" cy="29" rx="11" ry="8"/><ellipse cx="40" cy="34" rx="11" ry="8"/></g><circle cx="24" cy="43" r="6" fill="#e2772b"/><circle cx="24" cy="43" r="2" fill="#ffd566"/>${leaf(36, 24)}`,
  noodles: `${bowl('#f0b64a', '#b3261e')}<g fill="none" stroke="#ffe09a" stroke-width="3" stroke-linecap="round"><path d="M14 28c4-13 13-13 14-1M23 29c3-16 14-15 15-1M34 28c3-12 13-11 15 1"/></g><path d="M40 4L30 25M48 6L35 26" stroke="#7a4a22" stroke-width="2.500" stroke-linecap="round"/><circle cx="21" cy="29" r="2.500" fill="#e2572b"/>${leaf(36, 30)}`,
  curry: `${bowl('#e2572b', '#0d5c3d')}<g fill="#fff0cf" stroke="#f2c879"><rect x="19" y="25" width="8" height="6" rx="1.500" transform="rotate(-12 23 28)"/><rect x="31" y="28" width="8" height="6" rx="1.500" transform="rotate(10 35 31)"/><rect x="39" y="24" width="7" height="6" rx="1.500"/></g><path d="M25 24c5-3 10 2 15-1" stroke="#fff" stroke-width="1.500" fill="none"/>${leaf(29, 26, -20)}`,
  meat: `${bowl('#9c3b1b', '#e0a021')}<path d="M20 31c-4-8 5-15 13-10 6 4 5 12-2 13-5 1-8 1-11-3z" fill="#c9692e"/><path d="M36 23l10-8" stroke="#fff3df" stroke-width="4" stroke-linecap="round"/><circle cx="47" cy="13" r="3" fill="#fff3df"/>${leaf(24, 25)}`,
  bread: `${plate}<path d="M13 32c0-11 9-15 19-15s19 4 19 15z" fill="#e39a3b"/><rect x="12" y="32" width="40" height="5" rx="2.500" fill="#5fb35a"/><rect x="13" y="36" width="38" height="4" rx="2" fill="#e2572b"/><path d="M13 40h38c0 6-4 8-8 8H21c-4 0-8-2-8-8z" fill="#d98a2f"/><g fill="#fff3d6"><circle cx="26" cy="24" r="1.200"/><circle cx="34" cy="22" r="1.200"/><circle cx="40" cy="26" r="1.200"/></g>`,
  chaat: `${plate}<g fill="#e8ab4c" stroke="#b9772a"><circle cx="22" cy="30" r="8"/><circle cx="40" cy="28" r="8"/><circle cx="32" cy="42" r="8"/></g><g fill="#6a3d1c"><circle cx="22" cy="28" r="4"/><circle cx="40" cy="26" r="4"/><circle cx="32" cy="40" r="4"/></g><g fill="#7bc96b"><circle cx="21" cy="27" r="1.500"/><circle cx="41" cy="25" r="1.500"/><circle cx="33" cy="39" r="1.500"/></g>`,
  sweet: `${bowl('#fff6e0', '#d6336c')}<g fill="#a5501f"><circle cx="24" cy="25" r="7"/><circle cx="39" cy="26" r="7"/></g><g fill="#fff" opacity=".5"><ellipse cx="22" cy="22" rx="2.500" ry="1.500"/><ellipse cx="37" cy="23" rx="2.500" ry="1.500"/></g><g fill="#7bc96b"><rect x="28" y="30" width="4" height="1.800" rx="1"/><rect x="33" y="33" width="4" height="1.800" rx="1"/></g>`,
  salad: `${bowl('#7bc96b', '#2b6cb0')}<g><path d="M14 28c1-9 9-12 13-6 3-9 12-8 13 0 5-5 11 0 10 7-9 5-28 5-36-1z" fill="#57b04a"/><circle cx="24" cy="25" r="4" fill="#e2572b"/><circle cx="39" cy="24" r="4" fill="#ffd566"/><circle cx="32" cy="29" r="3" fill="#fff"/></g>`,
  sea: `${plate}<path d="M12 33c8-13 24-13 32 0-8 13-24 13-32 0z" fill="#e8892b"/><path d="M42 33l10-8v16z" fill="#c9692e"/><circle cx="20" cy="31" r="2" fill="#14231c"/><path d="M27 26c3 4 3 10 0 14M33 26c3 4 3 10 0 14" stroke="#b86a1c" stroke-width="1.800" fill="none"/><circle cx="36" cy="49" r="4" fill="#ffe066"/>`,
};
const KINDS = [
  [/biryani|rice|khichdi|upma/i, 'rice'],
  [/dosa/i, 'dosa'],
  [/idli|vada$|vada \(/i, 'idli'],
  [/noodle|chinese/i, 'noodles'],
  [/prawn|crab|fish|sea ?food/i, 'sea'],
  [/chicken|mutton|rogan|egg/i, 'meat'],
  [/pav|bhature|paratha|roll|dabeli/i, 'bread'],
  [/puri|chaat|street|manchurian/i, 'chaat'],
  [/salad|quinoa|bowl|healthy/i, 'salad'],
  [/rasmalai|custard|chikki|jamun|brownie|dessert/i, 'sweet'],
];

export function dishArt(name) {
  const kind = KINDS.find(([re]) => re.test(name))?.[1] ?? 'curry';
  return svg(`<svg viewBox="0 0 64 64">${ART[kind]}</svg>`, `art art-${kind}`);
}
export function svg(markup, className = '') {
  const node = new DOMParser().parseFromString(
    markup.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '),
    'image/svg+xml',
  ).documentElement;
  node.setAttribute('class', className);
  node.setAttribute('aria-hidden', 'true');
  return document.importNode(node, true);
}
export const lamp = () =>
  svg(
    `<svg viewBox="0 0 72 64"><g class="smoke" fill="none" stroke="#ffd23f" stroke-width="4" stroke-linecap="round"><path d="M12 24c-7-6 3-10-2-17"/><path d="M21 22c-5-5 2-8-1-13"/></g><path d="M10 31c7 0 10 3 15 3h27c8 0 9 14-3 18H31C20 52 17 35 10 31z" fill="#ffd23f"/><path d="M53 36c13-6 15 9 1 12" fill="none" stroke="#ffd23f" stroke-width="4"/><path d="M29 33c1-8 17-8 18 0z" fill="#f2a900"/><circle cx="38" cy="24" r="3" fill="#ffd23f"/><path d="M29 53h20l4 6H25z" fill="#f2a900"/><g fill="#14231c"><circle cx="33" cy="41" r="2"/><circle cx="43" cy="41" r="2"/></g><path d="M35 45c2 2 4 2 6 0" stroke="#14231c" stroke-width="1.800" fill="none" stroke-linecap="round"/></svg>`,
    'lamp',
  );
export const scooter = () =>
  svg(
    '<svg viewBox="0 0 64 48"><g fill="none" stroke-linecap="round"><path d="M20 36h20l7-20h-7" stroke="#0d5c3d" stroke-width="5"/></g><rect x="7" y="13" width="17" height="15" rx="3" fill="#ffd23f"/><path d="M10 31h20l4 6H8z" fill="#0d5c3d"/><path d="M28 29l3-11h6l3 9" stroke="#d9482b" stroke-width="6" fill="none" stroke-linejoin="round"/><circle cx="34" cy="10" r="6" fill="#d9482b"/><path d="M34 10h7" stroke="#14231c" stroke-width="3"/><g class="wheel" fill="#fff" stroke="#14231c" stroke-width="4"><circle cx="16" cy="38" r="6"/><circle cx="47" cy="38" r="6"/></g></svg>',
    'scooter',
  );
