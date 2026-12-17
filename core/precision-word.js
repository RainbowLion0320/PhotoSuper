// Photoshop's integer working scale has an inclusive white point of 32768.
// The file format stores 0..65535. Rounding in both directions gives the
// nearest stable file word. This operation is idempotent and never shifts a
// sample by more than one. Do not apply it to original high precision data
// during ordinary saves.
export function photoshopWord(word) {
  return word <= 32768 ? (word + 1) & ~1 : (word - 1) | 1
}

export const byteToPhotoshop = Uint16Array.from({ length: 256 }, (_, v) => photoshopWord(v * 257))

// Recover the file word before rounding a normalized float back to a
// Photoshop working level. Near white, Float32 can turn 65526 / 65535
// into an exact half step and send it to 32764 instead of 32763.
// The caller passes a bounded [0,1] integer-channel sample.
export const workingLevel16 = (value) => (Math.round(value * 65535) + 1) >>> 1
