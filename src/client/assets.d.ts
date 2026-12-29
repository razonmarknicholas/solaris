declare module '*.webp' {
  const url: string;
  export default url;
}
declare module '*.mp3' {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}
declare module '*.bin' {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}
