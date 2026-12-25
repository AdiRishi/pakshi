/**
 * The largest file that comes with one call, in bytes. Several can arrive at once, and the Runtime
 * has each of them in memory. A larger one travels in parts.
 */
export const mostInOneGo = 2 * 1024 * 1024;
