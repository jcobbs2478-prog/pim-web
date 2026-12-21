// Skins: the same seven colour schemes as PIM on the PC. Loaded as a plain script in <head> so the saved skin is on
// the page before it first paints (no flash of the default colours). The choice is kept per device.
(function () {
  const SKINS = [
    { id: 'classic', name: 'Classic', mood: 'The original PIM look. Follows the device’s light or dark setting.', theme: null },
    { id: 'sky', name: 'iCloud Sky', mood: 'Bright blue sky behind floating white cards.', theme: '#9cd9ff' },
    { id: 'coral', name: 'Coral Sunset', mood: 'A warm peach-to-rose glow that matches the icon.', theme: '#ffe0ba' },
    { id: 'sage', name: 'Sage Garden', mood: 'Soft greens for a calm, unhurried day.', theme: '#e6f1dd' },
    { id: 'lavender', name: 'Lavender Mist', mood: 'Gentle lilac with a touch of violet.', theme: '#f2e9ff' },
    { id: 'midnight', name: 'Midnight', mood: 'Deep navy dark mode, easy on the eyes at night.', theme: '#0c1220', dark: true },
    { id: 'aurora', name: 'Aurora', mood: 'A dark violet-to-teal glow with bright teal highlights.', theme: '#251258', dark: true },
  ];
  const KEY = 'pim.skin';

  function apply(id) {
    const skin = SKINS.find(s => s.id === id) || SKINS[0];
    const root = document.documentElement;
    root.dataset.skin = skin.id;
    root.classList.toggle('float', skin.id !== 'classic');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const darkOs = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
      meta.content = skin.theme || (darkOs ? '#111114' : '#ffffff');
    }
    return skin;
  }

  let current = apply(localStorage.getItem(KEY));
  window.PIMSkins = {
    list: SKINS,
    get current() { return current; },
    set(id) { current = apply(id); localStorage.setItem(KEY, current.id); },
  };
})();
