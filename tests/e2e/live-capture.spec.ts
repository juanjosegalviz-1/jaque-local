import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const framesDir = path.resolve('tests/fixtures/live');

function framesFor(orientation: 'white' | 'black', count: number): string[] {
  const frames: string[] = [];
  for (let i = 0; i < count; i++) {
    const file = path.join(framesDir, `${orientation}-${String(i).padStart(2, '0')}.png`);
    frames.push(`data:image/png;base64,${fs.readFileSync(file).toString('base64')}`);
  }
  return frames;
}

/**
 * Simula getDisplayMedia con un canvas que dibuja fotogramas reales de una
 * partida (tests/fixtures/live/*.png). El resto del flujo —stream de vídeo,
 * reconocimiento ONNX, tracker, motor— es exactamente el de producción.
 */
async function prepareFakeScreenShare(
  context: BrowserContext,
  frames: string[],
  displaySurface: 'monitor' | 'window' | 'browser' | null = null,
): Promise<void> {
  await context.addInitScript(
    ({ frames, displaySurface }) => {
      const imgs = frames.map((src) => {
        const img = new Image();
        img.src = src;
        return img;
      });
      const ready = Promise.all(imgs.map((img) => img.decode().catch(() => undefined)));
      let idx = 0;
      let ctx: CanvasRenderingContext2D | null = null;
      const draw = () => {
        if (!ctx) return;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, 1440, 900);
        const img = imgs[idx];
        if (img && img.complete) ctx.drawImage(img, 0, 0, 1440, 900);
      };
      (window as unknown as { __setLiveFrame: (n: number) => void }).__setLiveFrame = (next: number) => {
        idx = next;
        draw();
      };
      (window as unknown as { __liveStream?: MediaStream }).__liveStream = undefined;
      navigator.mediaDevices.getDisplayMedia = async () => {
        await ready;
        const canvas = document.createElement('canvas');
        canvas.width = 1440;
        canvas.height = 900;
        ctx = canvas.getContext('2d');
        draw();
        const stream = canvas.captureStream(15);
        if (displaySurface) {
          const track = stream.getVideoTracks()[0];
          if (track) {
            const original = track.getSettings.bind(track);
            track.getSettings = () => ({ ...original(), displaySurface, width: 1440, height: 900 });
          }
        }
        (window as unknown as { __liveStream?: MediaStream }).__liveStream = stream;
        return stream;
      };
    },
    { frames, displaySurface },
  );
}

async function startSharing(page: Page) {
  await page.goto('/');
  await expect(page.locator('.live-center .chessboard')).toBeVisible();
  await page.locator('.source-panel').getByRole('button', { name: /Compartir pantalla/ }).click();
  await expect(page.locator('.capture-preview')).toBeVisible();
  await expect(page.locator('.capture-box')).toBeVisible({ timeout: 25_000 });
}

const sourceFen = (page: Page) => page.locator('.source-panel .fen-box code');

test.describe('Captura en vivo (getDisplayMedia simulado)', () => {
  test('blancas abajo: detección automática, jugadas en tiempo real y sincronización manual', async ({ context }) => {
    await prepareFakeScreenShare(context, framesFor('white', 6));
    const page = await context.newPage();
    await startSharing(page);

    // Primera sincronización: posición inicial y "tú = blancas" por orientación.
    await expect(sourceFen(page)).toContainText('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq', { timeout: 25_000 });
    await expect(page.locator('.source-panel .side-toggle__btn.is-active')).toContainText('Blancas');
    await expect(page.locator('.source-panel .source-card:has(.side-toggle) .mini-mode')).toContainText('Auto');
    await expect(page.locator('.source-panel .source-card__hint')).toContainText('blancas abajo');
    await expect(page.locator('.source-panel .sync-state')).toContainText('Sincronizado');
    await expect(page.locator('.topbar__side')).toContainText('Tú · Blancas · auto');
    await expect(page.locator('.rec-label').first()).toContainText('Tu mejor jugada');

    // 1.e4 detectado: pasa a turno del rival con flecha ámbar.
    await page.evaluate(() => (window as unknown as { __setLiveFrame: (n: number) => void }).__setLiveFrame(1));
    await expect(sourceFen(page)).toContainText('/4P3/8/PPPP1PPP/RNBQKBNR b KQkq', { timeout: 20_000 });
    await expect(page.locator('.rec-card')).toHaveClass(/rec-card--rival/);
    await expect(page.locator('.rec-label').first()).toContainText('Mejor respuesta del rival');
    await expect(page.locator('.movelist__row').first()).toContainText('e4');

    // 1...e5 detectado: vuelve a ser nuestro turno.
    await page.evaluate(() => (window as unknown as { __setLiveFrame: (n: number) => void }).__setLiveFrame(2));
    await expect(sourceFen(page)).toContainText('/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq', { timeout: 20_000 });
    await expect(page.locator('.rec-label').first()).toContainText('Tu mejor jugada');
    await expect(page.locator('.movelist__row').first()).toContainText('e5');

    // Desactivar sincronización automática: los fotogramas nuevos no avanzan solos.
    await page.getByRole('button', { name: 'Ajustes' }).click();
    const modal = page.locator('.modal');
    await modal.locator('.toggle-row', { hasText: 'Sincronización automática' }).click();
    await modal.getByRole('button', { name: 'Listo' }).click();
    await expect(modal).toBeHidden();

    await page.evaluate(() => (window as unknown as { __setLiveFrame: (n: number) => void }).__setLiveFrame(3));
    await page.waitForTimeout(2200);
    await expect(sourceFen(page)).toContainText('/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq');

    // Forzar sincronización aplica la lectura actual (aunque sea un salto → resincroniza).
    await page.locator('.source-panel').getByRole('button', { name: /Forzar sincronización/ }).click();
    await expect(sourceFen(page)).toContainText('/5N2/PPPP1PPP/RNBQKB1R b KQkq', { timeout: 15_000 });

    // Detener la captura cierra el stream y vuelve a los botones de fuente.
    await page.locator('.source-panel').getByRole('button', { name: /Detener/ }).click();
    await expect(page.locator('.capture-preview')).toHaveCount(0);
    await expect(page.locator('.source-actions')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __liveStream: MediaStream }).__liveStream.getTracks()[0].readyState)).toBe('ended');
  });

  test('zona fija: encuadrar el tablero a mano aisla la lectura de cualquier HUD de la app o juego', async ({ context }) => {
    await prepareFakeScreenShare(context, framesFor('white', 2));
    const page = await context.newPage();
    await startSharing(page);

    await expect(sourceFen(page)).toContainText('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq', { timeout: 25_000 });
    await expect(page.locator('.capture-box__tag')).toHaveText('Tablero detectado');

    await page.locator('.source-panel').getByRole('button', { name: /Encuadrar/ }).click();
    const preview = page.locator('.capture-preview');
    await expect(preview).toHaveClass(/is-cropping/);
    await expect(page.locator('.capture-preview__crop-tip')).toContainText('Arrastra un rectángulo');

    // El tablero de los fixtures ocupa x: 25–75 %, y: 12–92 % del fotograma.
    const bb = await preview.boundingBox();
    expect(bb).not.toBeNull();
    if (!bb) return;
    const sx = bb.x + bb.width * 0.235;
    const sy = bb.y + bb.height * 0.105;
    const ex = bb.x + bb.width * 0.765;
    const ey = bb.y + bb.height * 0.935;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move((sx + ex) / 2, (sy + ey) / 2, { steps: 4 });
    await page.mouse.move(ex, ey, { steps: 6 });
    await page.mouse.up();

    await expect(preview).not.toHaveClass(/is-cropping/);
    await expect(page.locator('.capture-region')).toBeVisible();
    await expect(page.locator('.capture-region__tag')).toHaveText('Zona fija');
    await expect(page.locator('.capture-box')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.capture-box__tag')).toHaveText('Tablero detectado');
    await expect(sourceFen(page)).toContainText('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq');

    // La lectura por zona sigue detectando jugadas nuevas.
    await page.evaluate(() => (window as unknown as { __setLiveFrame: (n: number) => void }).__setLiveFrame(1));
    await expect(sourceFen(page)).toContainText('/4P3/8/PPPP1PPP/RNBQKBNR b KQkq', { timeout: 20_000 });
    await expect(page.locator('.capture-region')).toBeVisible();

    // Volver a detección automática.
    await page.locator('.source-panel').getByRole('button', { name: /Quitar zona/ }).click();
    await expect(page.locator('.capture-region')).toHaveCount(0);
    await expect(page.locator('.capture-box')).toBeVisible({ timeout: 20_000 });
    await expect(sourceFen(page)).toContainText('/4P3/8/PPPP1PPP/RNBQKBNR b KQkq');
  });

  test('overlay sobre el juego: envía tablero y jugada al proceso nativo y se apaga al quitarlo', async ({ context }) => {
    await prepareFakeScreenShare(context, framesFor('white', 2), 'monitor');
    const page = await context.newPage();
    await startSharing(page);

    await expect(page.locator('.overlay-card')).toBeVisible();
    await expect(page.locator('.overlay-card')).toContainText('Resalta la jugada sobre el juego');
    await page.locator('.overlay-card').getByRole('button', { name: /Activar/ }).click();
    await expect(page.locator('.overlay-card')).toHaveClass(/is-active/, { timeout: 10_000 });
    await expect(page.locator('.overlay-card')).toContainText('Activo');

    // El proceso Python de overlay debe estar vivo y recibiendo el estado.
    await expect
      .poll(() => page.evaluate(() => fetch('/api/overlay/status').then((r) => r.json()).then((s) => s.running)), { timeout: 10_000 })
      .toBe(true);

    // Posición inicial: una jugada legal para el usuario con el tablero normalizado.
    // (La mejor jugada exacta puede variar entre e4, d4 o Nf3 según el hilo del motor).
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const s = await fetch('/api/overlay/state').then((r) => r.json());
            return s.active && s.status === 'ready' && s.move?.tone === 'user' && /^[a-h][1-8]$/.test(s.move?.from ?? '');
          }),
        { timeout: 15_000 },
      )
      .toBe(true);
    const payload = await page.evaluate(() => fetch('/api/overlay/state').then((r) => r.json()));
    expect(payload.move.from).not.toBe(payload.move.to);
    expect(payload.move.to).toMatch(/^[a-h][1-8]$/);
    expect(payload.move.title).toMatch(/^TU JUGADA · \S+/);
    expect(typeof payload.move.evalText).toBe('string');
    expect(payload.board.x0).toBeGreaterThan(0.2);
    expect(payload.board.x0).toBeLessThan(0.3);
    expect(payload.board.x1).toBeGreaterThan(0.7);
    expect(payload.board.x1).toBeLessThan(0.8);
    expect(payload.running).toBe(true);

    // Nueva jugada en la pantalla capturada: el overlay pasa a mostrar la respuesta del rival.
    await page.evaluate(() => (window as unknown as { __setLiveFrame: (n: number) => void }).__setLiveFrame(1));
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const s = await fetch('/api/overlay/state').then((r) => r.json());
            return s.status === 'ready' && s.move?.tone === 'rival' && /^RIVAL · /.test(s.move?.title ?? '') && s.board !== null;
          }),
        { timeout: 15_000 },
      )
      .toBe(true);

    // Quitar overlay detiene el proceso nativo.
    await page.locator('.overlay-card').getByRole('button', { name: /Quitar/ }).click();
    await expect(page.locator('.overlay-card')).not.toHaveClass(/is-active/);
    await expect
      .poll(() => page.evaluate(() => fetch('/api/overlay/status').then((r) => r.json()).then((s) => s.running)), { timeout: 8_000 })
      .toBe(false);
  });

  test('overlay: si se comparte una pestaña/ventana avisa de que hay que compartir la pantalla completa', async ({ context }) => {
    await prepareFakeScreenShare(context, framesFor('white', 1), 'browser');
    const page = await context.newPage();
    await startSharing(page);
    await expect(page.locator('.overlay-card')).toBeVisible();
    await expect(page.locator('.overlay-card__msg--warn')).toContainText('Pantalla completa');
    await expect(page.locator('.overlay-card').getByRole('button', { name: /Activar/ })).toBeDisabled();
  });

  test('negras abajo: detecta tu color, actualiza el turno y permite forzar color manual', async ({ context }) => {
    await prepareFakeScreenShare(context, framesFor('black', 3));
    const page = await context.newPage();
    await startSharing(page);

    await expect(sourceFen(page)).toContainText('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq', { timeout: 25_000 });
    await expect(page.locator('.source-panel .side-toggle__btn.is-active')).toContainText('Negras');
    await expect(page.locator('.source-panel .source-card__hint')).toContainText('negras abajo');
    await expect(page.locator('.topbar__side')).toContainText('Tú · Negras · auto');
    await expect(page.locator('.live-center .chessboard')).toHaveAttribute('data-orientation', 'black');
    // Empiezan blancas: es turno del rival.
    await expect(page.locator('.rec-card')).toHaveClass(/rec-card--rival/);
    await expect(page.locator('.rec-label').first()).toContainText('Mejor respuesta del rival');
    const rivalSan = (await page.locator('.rec-san').textContent())?.trim();
    expect(rivalSan).toBe('e4');

    // 1.e4: ahora sí es nuestro turno.
    await page.evaluate(() => (window as unknown as { __setLiveFrame: (n: number) => void }).__setLiveFrame(1));
    await expect(sourceFen(page)).toContainText('/4P3/8/PPPP1PPP/RNBQKBNR b KQkq', { timeout: 20_000 });
    await expect(page.locator('.rec-label').first()).toContainText('Tu mejor jugada');
    await expect(page.locator('.live-center .chessboard')).toHaveAttribute('data-orientation', 'black');
    await expect(page.locator('.source-panel .side-toggle__btn.is-active')).toContainText('Negras');

    // Cambio manual a blancas y vuelta a automático.
    await page.locator('.source-panel .side-toggle__btn', { hasText: 'Blancas' }).click();
    await expect(page.locator('.source-panel .source-card:has(.side-toggle) .mini-mode')).toContainText('Manual');
    await expect(page.locator('.rec-label').first()).toContainText('Mejor respuesta del rival');
    await page.locator('.source-panel .source-card__auto-link').click();
    await expect(page.locator('.source-panel .source-card:has(.side-toggle) .mini-mode')).toContainText('Auto');
    await expect(page.locator('.source-panel .side-toggle__btn.is-active')).toContainText('Negras');
    await expect(page.locator('.rec-label').first()).toContainText('Tu mejor jugada');
  });
});
