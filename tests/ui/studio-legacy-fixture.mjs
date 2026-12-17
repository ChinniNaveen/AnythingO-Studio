// Keep the existing project fixture independent from the first-use showcase.
export async function openLegacyStudioFixture(page) {
  await page.addInitScript(() => localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
    title: 'The first meeting', location: 'Abandoned station', setting: 'interior',
    characters: [{ name: 'Mira' }, { name: 'Pip' }],
    shots: [
      { title: 'Establish the station', camera: 'wide', characterMovement: 'forward', duration: 3 },
      { title: 'The encounter', camera: 'medium', movement: 'push', duration: 3 },
      { title: 'A new friend', camera: 'close', duration: 3 },
    ],
  })));
}
