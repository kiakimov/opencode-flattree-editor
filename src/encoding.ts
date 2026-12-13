export const encodings = ["UTF-8", "UTF-8 BOM", "UTF-16LE", "UTF-16BE", "Windows-1251"] as const;
export type Encoding = typeof encodings[number];
