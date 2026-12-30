declare module "three/examples/jsm/libs/utif.module.js" {
  /** One picture in the file. Its tags are `t256` and so on. */
  export interface Ifd { width: number; height: number; data?: Uint8Array; t256?: number[]; t257?: number[]; t258?: number[]; t259?: number[]; t262?: number[]; t277?: number[]; t284?: number[]; t338?: number[]; t339?: number[] }
  const UTIF: {
    decode(file: ArrayBuffer): Ifd[];
    decodeImage(file: ArrayBuffer, ifd: Ifd): void;
    toRGBA8(ifd: Ifd): Uint8Array;
    _inflateRaw(packed: Uint8Array): Uint8Array;
  };
  export default UTIF;
}
