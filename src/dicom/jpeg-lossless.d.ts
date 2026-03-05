declare module "jpeg-lossless-decoder-js" {
  export class Decoder {
    decode(data: ArrayBuffer): Uint16Array;
  }
}
