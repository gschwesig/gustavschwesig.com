// Project cards: play the loop over the still on hover; on touch screens while the card is in view.
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canHover = matchMedia('(hover: hover) and (pointer: fine)').matches;
  document.querySelectorAll('.project .shot').forEach((shot) => {
    const v = shot.querySelector('video');
    if (!v) return;
    const play = () => {
      const show = () => shot.classList.add('playing');
      if (v.readyState >= 2) show(); else v.addEventListener('loadeddata', show, { once: true });
      v.play().catch(() => shot.classList.remove('playing'));
    };
    const stop = () => {
      shot.classList.remove('playing');
      setTimeout(() => { if (!shot.classList.contains('playing')) { v.pause(); v.currentTime = 0; } }, 350);
    };
    if (canHover) {
      shot.addEventListener('mouseenter', play);
      shot.addEventListener('mouseleave', stop);
      shot.addEventListener('focus', play);
      shot.addEventListener('blur', stop);
    } else {
      new IntersectionObserver(([e]) => (e.isIntersecting ? play() : stop()), { threshold: 0.6 }).observe(shot);
    }
  });
})();
