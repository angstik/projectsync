// Catalogue d'avatars (emoji, aucune ressource à télécharger) et préparation des photos.

export const AVATAR_GROUPS = [
  { label: 'Plantes', items: ['🌱', '🌿', '🍀', '🌵', '🌴', '🌲', '🌳', '🌻', '🌷', '🌹', '🌸', '🪷', '🍁', '🍄', '🪴', '🌾', '🪻', '🎋'] },
  { label: 'Animaux', items: ['🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐸', '🐵', '🦉', '🦅', '🐧', '🐢', '🐙', '🦋', '🐝', '🐞', '🦔', '🦦', '🐳', '🐬', '🦈', '🦩', '🦜', '🐺', '🦌', '🦒', '🐘', '🦘', '🐿️', '🦎'] },
  { label: 'Métiers', items: ['🧑‍💻', '🧑‍🔬', '🧑‍🏫', '🧑‍⚕️', '🧑‍🍳', '🧑‍🌾', '🧑‍🔧', '🧑‍🏭', '🧑‍💼', '🧑‍🎨', '🧑‍🚀', '🧑‍🚒', '🧑‍✈️', '🧑‍⚖️', '🕵️', '🧑‍🎤', '👷', '🧑‍🎓'] },
  { label: 'Actions et sports', items: ['🏃', '🚴', '🏊', '🧗', '🏄', '⛷️', '🧘', '🤸', '🤿', '🪂', '🛹', '🏹', '🎯', '⛵', '🥋', '🏓', '⚽', '🏀'] },
  { label: 'Objets', items: ['🧭', '🔭', '🔬', '💡', '🔑', '🧩', '🎲', '📐', '🖋️', '📚', '🧪', '⚙️', '🛠️', '🪁', '🎸', '🎻', '📷', '⌛', '🗝️', '🪄', '🧲', '🔔'] },
  { label: 'Nature et ciel', items: ['☀️', '🌙', '⭐', '🌈', '⚡', '❄️', '🔥', '🌊', '⛰️', '🌋', '🏝️', '🪐', '☄️', '🌪️'] },
  { label: 'Saveurs', items: ['🍎', '🍋', '🍉', '🍇', '🥑', '🌶️', '🥐', '🧀', '🍕', '🍩', '☕', '🍵', '🫖', '🍯'] },
  { label: 'Transports', items: ['🚀', '✈️', '🚂', '🚲', '🛴', '🚁', '🛶', '🚤', '🏎️', '🛸'] },
  { label: 'Formes et symboles', items: ['🔷', '🔶', '🟣', '🟢', '🔺', '💎', '♾️', '☯️', '🎵', '❤️', '💫', '🌀'] },
];

/** Recadre et compresse une photo (carré 128 px, JPEG) : quelques ko, stockés dans le dépôt de données. */
export async function photoToAvatar(file, size = 128) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Choisissez une image');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Image illisible')); i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

export const isPhotoData = v => typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 200000;

/** Couleurs standard proposées pour un contributeur (le sélecteur natif permet n'importe quelle autre). */
export const COLOR_PALETTE = [
  '#2f6db3', '#0b7a6c', '#2e7d32', '#7cb342', '#f9a825', '#ef6c00', '#d84315', '#c62828',
  '#ad1457', '#6a1b9a', '#4527a0', '#283593', '#00838f', '#5d4037', '#546e7a', '#212121',
];

export const isColor = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** Texte foncé ou clair selon la luminance de la couleur de fond. */
export function needsDarkText(hex) {
  if (!isColor(hex)) return false;
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
}
