// Impede o bloqueio automático enquanto o app está na frente. Ao sair do app, o iPhone volta ao normal.
let trava = null, pedindo = false;
export const telaAcesa = () => !!trava && !trava.released;
export async function manterTela() {
  if (telaAcesa() || pedindo || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
  pedindo = true;
  try { trava = await navigator.wakeLock.request('screen'); } catch { trava = null; } // ex.: Modo Pouca Energia
  pedindo = false;
}
document.addEventListener('visibilitychange', manterTela);
document.addEventListener('pointerup', manterTela); // o iPhone pode exigir um toque
setInterval(manterTela, 10000); // se o sistema soltar a trava, pede de novo
manterTela();
