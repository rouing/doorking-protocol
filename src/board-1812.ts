/**
 * @module board-1812
 *
 * Browser-safe pure numeric and tuple geometry constants for DoorKing 1812 Access Plus (`data1812.bin`)
 * and cross-family card number bounds. Zero Node `Buffer` imports.
 */

export const SERIES1812_IMAGE_SIZE = 6_144;
export const SERIES1812_MAX_RELAYS = 8;
export const SERIES1812_BUILT_IN_RELAYS = 2;
export const SERIES1812_ENTRY_CODE_DIGITS = 5;

/** Canonical lowercase cache filename and image geometry. */
export const DATA1812_FILE = 'data1812.bin';
export const DATA1812_SIZE = SERIES1812_IMAGE_SIZE; // 6,144 bytes (0x1800)
export const DATA1812_BLOCK_SIZE = 64;
export const DATA1812_BLOCK_COUNT = 96; // 96 * 64 === 6,144
export const DATA1812_FILL_BYTE = 0xff;

/** Read-only opcode-`0x19` diagnostic tail in `data1812.bin`. */
export const TROUBLESHOOTING_OFFSET = 0x17d4;
export const TROUBLESHOOTING_SIZE = 21;

/** Read-only opcode-`0x19` diagnostic tail excluded during post-send verification (`[start, end)`). */
export const VERIFY_IGNORE_1812: readonly (readonly [number, number])[] = [
  [TROUBLESHOOTING_OFFSET, TROUBLESHOOTING_OFFSET + TROUBLESHOOTING_SIZE],
];

/** Cross-family card/device number bounds (`0x0000..0xFF7D`; `0xFF7E..0xFFFF` are reserved board status events). */
export const MIN_CARD_NUMBER = 0;
export const MAX_CARD_NUMBER = 65405;
