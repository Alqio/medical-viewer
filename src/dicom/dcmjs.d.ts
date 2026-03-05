declare module "dcmjs" {
  const dcmjs: {
    data: {
      DicomMessage: {
        readFile(arrayBuffer: ArrayBuffer): {
          meta: Record<string, unknown>;
          dict: Record<string, unknown>;
        };
      };
      DicomMetaDictionary: {
        naturalizeDataset(
          dataset: Record<string, unknown>,
        ): Record<string, unknown>;
      };
    };
  };
  export default dcmjs;
}
