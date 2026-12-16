import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const fixtures = path.resolve('tests/fixtures');

async function waitRecommendation(page: Page) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('.rec-card:not(.rec-card--loading):not(.rec-card--offline) .rec-san, .rec-card--terminal .rec-terminal-title');
      return Boolean(el && el.textContent && el.textContent.trim().length > 0);
    },
    null,
    { timeout: 30_000 },
  );
}

test.describe('Jaque Local', () => {
  test('en vivo: análisis local y cambio de tema sin recargar', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await expect(page.locator('.live-center .chessboard')).toBeVisible();
    await waitRecommendation(page);
    await expect(page.locator('.rec-label').first()).toContainText('Tu mejor jugada');
    await expect(page.locator('.engine-chip')).toContainText('Stockfish 19');
    await expect(page.locator('.engine-chip')).toContainText('Verdugo');
    await expect(page.locator('.line-row').first()).toBeVisible();
    // El perfil Verdugo profundiza hasta 9 s y cierra solo: nunca se queda "pensando" indefinidamente.
    await expect(page.locator('.rec-engine').first()).toContainText('Análisis estable', { timeout: 14_000 });
    await expect(page.locator('.rec-win')).toContainText('Victoria');

    // Las piezas se mueven por teclado y actualizan el análisis.
    await page.getByRole('button', { name: 'Ajustes' }).click();
    const modal = page.locator('.modal');
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: '2', exact: true }).click();
    await modal.locator('.theme-option', { hasText: 'Océano' }).click();
    await modal.getByRole('button', { name: 'Listo' }).click();
    await expect(modal).toBeHidden();
    await expect(page.locator('.line-row')).toHaveCount(2, { timeout: 20_000 });
    await expect(page.locator('.chessboard')).toHaveAttribute('style', /#4f7fa3/);
    expect(errors).toEqual([]);
  });

  test('tablero: jugar, clasificar, deshacer y recuperar la sesión del historial', async ({ page }) => {
    const engineRequests: Array<{ type?: string; fen?: string; movesBaseFen?: string; moves?: string[] }> = [];
    page.on('websocket', (ws) => {
      if (!ws.url().includes('/ws/engine')) return;
      ws.on('framesent', (event) => {
        const payload = typeof event.payload === 'string' ? event.payload : Buffer.from(event.payload).toString('utf8');
        if (!payload.includes('"type":"analyze"')) return;
        try {
          engineRequests.push(JSON.parse(payload));
        } catch {
          /* frame parcial */
        }
      });
    });
    await page.goto('/');
    await page.waitForSelector('.chessboard');
    await waitRecommendation(page);
    await page.locator('.rail__item', { hasText: 'Tablero' }).click();
    await expect(page.locator('.board-screen')).toBeVisible();
    await waitRecommendation(page);

    // 1. e4 (clic origen, clic destino)
    await page.locator('.board-screen [data-square="e2"]').click();
    await expect(page.locator('.board-screen .square.is-target')).toHaveCount(2);
    await page.locator('.board-screen [data-square="e4"]').click();
    await expect(page.locator('.rec-label').first()).toContainText('Mejor jugada para las negras');
    await expect(page.locator('.board-screen .fen-box code')).toContainText('/4P3/');

    // 1... e5
    await page.locator('.board-screen [data-square="e7"]').click();
    await page.locator('.board-screen [data-square="e5"]').click();
    await expect(page.locator('.rec-label').first()).toContainText('Tu mejor jugada');
    await expect(page.locator('.movelist__row').first()).toContainText('e4');

    // El cliente envía el historial UCI a Stockfish para que evite repeticiones y
    // respete la regla de 50 jugadas (clave para rematar partidas ganadas).
    await expect
      .poll(() =>
        engineRequests.some(
          (m) =>
            m.type === 'analyze' &&
            typeof m.fen === 'string' &&
            m.fen.includes('/4p3/4P3/') &&
            typeof m.movesBaseFen === 'string' &&
            m.movesBaseFen.startsWith('rnbqkbnr/pppppppp/') &&
            JSON.stringify(m.moves) === JSON.stringify(['e2e4', 'e7e5']),
        ),
      )
      .toBe(true);

    // 2. Qh5?! (se clasifica como imprecisión/error, no como mejor)
    await page.locator('.board-screen [data-square="d1"]').click();
    await page.locator('.board-screen [data-square="h5"]').click();
    await expect(page.locator('.movelist__row').nth(1)).toContainText('Qh5', { timeout: 20_000 });
    await expect(page.locator('.movelist__row').nth(1).locator('.move-tag')).toBeVisible({ timeout: 20_000 });

    // Deshacer vuelve a la posición tras 1...e5
    await page.locator('.board-screen .board-footer').getByRole('button', { name: 'Deshacer' }).click();
    await expect(page.locator('.board-screen .fen-box code')).toContainText('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
    await expect(page.locator('.movelist__row')).toHaveCount(1);
    await expect(page.locator('.movelist__row').first()).toContainText('e5');

    // Autoguardado y recuperación
    await page.waitForTimeout(1100);
    await page.locator('.rail__item', { hasText: 'Historial' }).click();
    await expect(page.locator('.history-item').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.history-detail__head h2')).toContainText('Apertura de Peón de Rey');
    await expect(page.locator('.history-move-row').first()).toContainText('e4');
    await page.locator('.history-detail').getByRole('button', { name: 'Abrir en tablero' }).click();
    await expect(page.locator('.board-screen')).toBeVisible();
    await expect(page.locator('.board-screen .fen-box code')).toContainText('/4p3/');
    await expect(page.locator('.movelist__row').first()).toContainText('e5');
  });

  test('importar: FEN con mate en 1, jugada final y PGN', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.chessboard');
    await page.locator('.rail__item', { hasText: 'Importar' }).click();
    await page.getByRole('tab', { name: 'FEN' }).click();

    // FEN inválido: mensaje claro y sin romper la app
    await page.locator('#fen-input').fill('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1');
    await page.getByRole('button', { name: 'Analizar posición' }).click();
    await expect(page.locator('.field-error')).toContainText('jaque');

    await page.getByRole('button', { name: 'Mate en 1' }).click();
    await page.waitForSelector('.import-preview .chessboard');
    await expect(page.locator('.import-preview .rec-san')).toHaveText('Ra8#');
    await expect(page.locator('.import-preview .rec-label')).toContainText('Tu mejor jugada');

    await page.locator('.import-preview').getByRole('button', { name: 'Abrir en tablero' }).click();
    await expect(page.locator('.board-screen')).toBeVisible();
    await page.locator('.board-screen [data-square="a1"]').click();
    await page.locator('.board-screen [data-square="a8"]').click();
    await expect(page.locator('.rec-card--terminal .rec-terminal-title')).toHaveText('Jaque mate');
    await expect(page.locator('.board-screen .chessboard .square.is-check')).toHaveCount(1);

    // PGN
    await page.locator('.rail__item', { hasText: 'Importar' }).click();
    await page.getByRole('tab', { name: 'PGN' }).click();
    await page.getByRole('button', { name: 'Probar ejemplo' }).click();
    await page.getByRole('button', { name: 'Cargar PGN en el tablero' }).click();
    await expect(page.locator('.board-screen')).toBeVisible();
    await expect(page.locator('.rec-opening')).toContainText('Apertura Española');
    await expect(page.locator('.movelist__row')).toHaveCount(8);
  });

  test('importar captura: reconoce una imagen fiable y pide corregir una dudosa', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.chessboard');
    await page.locator('.rail__item', { hasText: 'Importar' }).click();
    const input = page.locator('input[type=file]');

    await input.setInputFiles(path.join(fixtures, 'vision/02-full-italian-cburnett-blue-black.png'));
    await expect(page.locator('.scan-result__status')).toContainText('Tablero reconocido', { timeout: 30_000 });
    await expect(page.locator('.scan-metrics')).toContainText('Negras abajo');
    const fen = await page.locator('.scan-result__fen code').textContent();
    expect(fen).toContain('r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq');
    await expect(page.locator('.import-preview .rec-san')).toBeVisible();
    await expect(page.locator('.import-preview .rec-label')).toContainText('Tu mejor jugada');
    // La orientación detectada (negras abajo) se puede voltear manualmente si hiciera falta.
    await expect(page.locator('.import-preview .chessboard')).toHaveAttribute('data-orientation', 'black');
    await page.locator('.import-preview').getByRole('button', { name: /Voltear/ }).click();
    await expect(page.locator('.import-preview .chessboard')).toHaveAttribute('data-orientation', 'white');
    await page.locator('.import-preview').getByRole('button', { name: /Voltear/ }).click();
    await expect(page.locator('.import-preview .chessboard')).toHaveAttribute('data-orientation', 'black');

    // Imagen sintética con piezas personalizadas (círculos con letras): el modelo
    // no debe analizarla a ciegas y ofrece el editor para corregirla.
    await input.setInputFiles(path.join(fixtures, 'vision/custom-pieces-board.png'));
    await expect(page.locator('.scan-result__status')).not.toContainText('Tablero reconocido', { timeout: 30_000 });
    await expect(page.locator('.import-empty--warn .import-empty__title')).toContainText('necesita unos ajustes');
    await expect(page.locator('.import-preview .chessboard')).toHaveCount(0);

    // Editor de piezas: cargar posición inicial, aplicar y analizar.
    await page.locator('.import-empty__actions').getByRole('button', { name: /Corregir piezas a mano/ }).click();
    await expect(page.locator('.editor-board .square')).toHaveCount(64);
    await page.locator('.editor-controls__row').getByRole('button', { name: 'Inicio' }).click();
    await page.getByRole('button', { name: 'Aplicar y analizar' }).click();
    await expect(page.locator('.import-preview .chessboard')).toBeVisible();
    await expect(page.locator('.import-preview .rec-san')).toBeVisible();
    await expect(page.locator('#fen-input')).toHaveValue('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  });

  test('tablero: coronar eligiendo dama, torre, alfil o caballo y cambiar de pieza deshaciendo', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.chessboard');
    await page.locator('.rail__item', { hasText: 'Importar' }).click();
    await page.getByRole('tab', { name: 'FEN' }).click();
    await page.locator('#fen-input').fill('7k/4P3/8/8/8/8/8/7K w - - 0 1');
    await page.getByRole('button', { name: 'Analizar posición' }).click();
    await page.waitForSelector('.import-preview .chessboard');
    await page.locator('.import-preview').getByRole('button', { name: 'Abrir en tablero' }).click();
    await expect(page.locator('.board-screen')).toBeVisible();
    await waitRecommendation(page);

    const choices: Array<{ label: string; piece: 'q' | 'r' | 'b' | 'n'; rank8: string; san: string; deadDraw: boolean }> = [
      { label: 'Coronar dama', piece: 'q', rank8: '4Q2k', san: 'e8=Q', deadDraw: false },
      { label: 'Coronar torre', piece: 'r', rank8: '4R2k', san: 'e8=R', deadDraw: false },
      // Rey + alfil o rey + caballo contra rey son tablas por material insuficiente.
      { label: 'Coronar alfil', piece: 'b', rank8: '4B2k', san: 'e8=B', deadDraw: true },
      { label: 'Coronar caballo', piece: 'n', rank8: '4N2k', san: 'e8=N', deadDraw: true },
    ];

    for (const choice of choices) {
      // Posición previa: peón blanco en e7, turno de las blancas (tu turno).
      await expect(page.locator('.board-screen .fen-box code')).toContainText('7k/4P3/8/8/8/8/8/7K w - - 0 1');
      await expect(page.locator('.rec-label').first()).toContainText('Tu mejor jugada');

      await page.locator('.board-screen [data-square="e7"]').click();
      await expect(page.locator('.board-screen .square.is-target')).toHaveCount(1); // solo e8
      await expect(page.locator('.board-screen [data-square="e8"]')).toHaveClass(/is-target/);
      await page.locator('.board-screen [data-square="e8"]').click();
      const promoDialog = page.locator('.board-screen .promotion');
      await expect(promoDialog).toBeVisible();
      await expect(promoDialog.getByRole('button')).toHaveCount(4);
      await expect(promoDialog.locator('.promotion__option img')).toHaveCount(4);
      await promoDialog.getByRole('button', { name: choice.label }).click();
      await expect(promoDialog).toHaveCount(0);

      // La pieza elegida aparece en e8, el turno pasa al rival y la jugada se registra.
      await expect(page.locator('.board-screen .fen-box code')).toContainText(`${choice.rank8}/8/8/8/8/8/8/7K b - - 0 1`);
      await expect(page.locator('.board-screen [data-square="e8"] img')).toHaveAttribute('src', new RegExp(`w${choice.piece.toUpperCase()}\\.svg$`));
      if (choice.deadDraw) {
        await expect(page.locator('.rec-card--terminal .rec-terminal-title')).toContainText('Tablas');
      } else {
        await expect(page.locator('.rec-label').first()).toContainText('Mejor jugada para las negras');
      }
      await expect(page.locator('.movelist__row').first()).toContainText(choice.san);

      // Deshacer vuelve al peón en e7 para probar otra elección de coronación.
      await page.locator('.board-screen .board-footer').getByRole('button', { name: 'Deshacer' }).click();
      await expect(page.locator('.board-screen .fen-box code')).toContainText('7k/4P3/8/8/8/8/8/7K w - - 0 1');
      await expect(page.locator('.board-screen [data-square="e7"] img')).toHaveAttribute('src', /wP\.svg$/);
      await expect(page.locator('.rec-label').first()).toContainText('Tu mejor jugada');
    }
  });

  test('ajustes: tiempos máximos de análisis y limpieza de caché sin perder el historial', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.chessboard');
    await waitRecommendation(page);

    // Crear una sesión con una jugada para comprobar que la limpieza no la borra.
    await page.locator('.rail__item', { hasText: 'Tablero' }).click();
    await page.waitForSelector('.board-screen .chessboard');
    await waitRecommendation(page);
    await page.locator('.board-screen [data-square="e2"]').click();
    await page.locator('.board-screen [data-square="e4"]').click();
    await expect(page.locator('.board-screen .fen-box code')).toContainText('/4P3/');
    await page.waitForTimeout(1000); // autoguardado
    // Simular una clave temporal antigua que debe desaparecer con la limpieza.
    await page.evaluate(() => {
      localStorage.setItem('jaque.tmp.basura', 'x'.repeat(2048));
      localStorage.setItem('jaque.cache.old', '{"x":1}');
    });

    await page.getByRole('button', { name: 'Ajustes' }).click();
    const modal = page.locator('.modal');
    await expect(modal).toBeVisible();
    const levelGroup = modal.getByRole('group', { name: 'Nivel de análisis' });
    await expect(levelGroup).toContainText('Máx. 0,4 s');
    await expect(levelGroup).toContainText('Máx. 1,2 s');
    await expect(levelGroup).toContainText('Máx. 4,5 s');
    await expect(levelGroup).toContainText('Verdugo');
    await expect(levelGroup).toContainText('Máx. 9 s');
    await expect(levelGroup.locator('button.is-active')).toContainText('Verdugo');
    await expect(modal).toContainText('Remate Verdugo');
    await expect(modal).toContainText('Perfil Verdugo');
    await expect(modal.getByRole('button', { name: /Reiniciar motor/ })).toBeVisible();
    const dataSection = modal.locator('.settings-section', { hasText: 'Datos y rendimiento' });
    await dataSection.scrollIntoViewIfNeeded();
    await expect(dataSection).toContainText('Historial');
    await expect(dataSection).toContainText('Limpieza automática');
    await expect(dataSection).toContainText('1 sesión');
    await expect(dataSection).toContainText('Claves temporales');

    // Guardar un ajuste para comprobar que la limpieza tampoco lo toca.
    await modal.locator('.toggle-row', { hasText: 'Avisos sonoros' }).click();
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('jaque.settings.v1')))
      .toContain('"sound":true');

    await dataSection.getByRole('button', { name: /Limpiar caché temporal ahora/ }).click();
    await expect(page.locator('.toast')).toContainText('Tus partidas e historial siguen intactos');
    const storage = await page.evaluate(() => ({
      temp1: localStorage.getItem('jaque.tmp.basura'),
      temp2: localStorage.getItem('jaque.cache.old'),
      sessions: JSON.parse(localStorage.getItem('jaque.sessions.v1') ?? '[]').length,
      settings: Boolean(localStorage.getItem('jaque.settings.v1')),
    }));
    expect(storage.temp1).toBeNull();
    expect(storage.temp2).toBeNull();
    expect(storage.sessions).toBeGreaterThanOrEqual(1);
    expect(storage.settings).toBe(true);
    await modal.getByRole('button', { name: 'Listo' }).click();

    // El historial y la partida siguen disponibles.
    await page.locator('.rail__item', { hasText: 'Historial' }).click();
    await expect(page.locator('.history-item').first()).toBeVisible();
    await expect(page.locator('.history-move-row').first()).toContainText('e4');
  });

  test('móvil: sin desbordamiento horizontal y tablero usable por toques', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await page.goto('/');
    await page.waitForSelector('.chessboard');
    await waitRecommendation(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await expect(page.locator('.rail')).toHaveCSS('position', 'fixed');
    await expect(page.locator('.mobile-source-bar')).toBeVisible();

    await page.locator('.rail__item', { hasText: 'Tablero' }).click();
    await page.waitForSelector('.board-screen .chessboard');
    await waitRecommendation(page);
    await page.locator('.board-screen [data-square="e2"]').tap();
    await page.locator('.board-screen [data-square="e4"]').tap();
    await expect(page.locator('.rec-label').first()).toContainText('Mejor jugada para las negras');
    await expect(page.locator('.board-screen .fen-box code')).toContainText('/4P3/');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await context.close();
  });
});
