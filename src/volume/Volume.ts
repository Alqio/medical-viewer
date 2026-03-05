import type { DicomSeries } from "../dicom/types";

export class Volume {
  /** 3D scalar field in HU (or rescaled values), stored as flat array in z-y-x order */
  readonly data: Float32Array;
  readonly dimX: number;
  readonly dimY: number;
  readonly dimZ: number;

  constructor(
    data: Float32Array,
    dimX: number,
    dimY: number,
    dimZ: number,
  ) {
    this.data = data;
    this.dimX = dimX;
    this.dimY = dimY;
    this.dimZ = dimZ;
  }

  get(x: number, y: number, z: number): number {
    return this.data[z * this.dimY * this.dimX + y * this.dimX + x];
  }
}

export function volumeFromSeries(series: DicomSeries): Volume {
  const images = series.images;
  if (images.length === 0) {
    throw new Error("Series has no images");
  }

  const { rows, columns } = images[0];
  const dimX = columns;
  const dimY = rows;
  const dimZ = images.length;

  const data = new Float32Array(dimX * dimY * dimZ);

  for (let z = 0; z < dimZ; z++) {
    const img = images[z];
    const { pixels, rescaleSlope, rescaleIntercept } = img;
    const offset = z * dimY * dimX;

    for (let i = 0; i < pixels.length; i++) {
      data[offset + i] = pixels[i] * rescaleSlope + rescaleIntercept;
    }
  }

  return new Volume(data, dimX, dimY, dimZ);
}
