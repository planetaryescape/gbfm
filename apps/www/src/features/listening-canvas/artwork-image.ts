const RETRIES = 2

export const tint = (rgb: readonly [number, number, number]) => `rgb(${rgb.join(' ')})`

export const showArtwork = (image: HTMLImageElement, artwork: string) => {
  let retries = 0
  image.classList.add('canvas-artwork')
  image.classList.remove('is-ready')

  const reveal = async () => {
    const shown = image.src
    await image.decode().catch(() => undefined)

    if (image.src === shown) image.classList.add('is-ready')
  }

  image.onload = () => void reveal()

  image.onerror = () => {
    if (retries >= RETRIES) return
    retries += 1
    image.src = `${artwork}${artwork.includes('?') ? '&' : '?'}retry=${retries}`
  }

  image.src = artwork
}
