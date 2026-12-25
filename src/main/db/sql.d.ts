declare module '*.sql?raw' {
  const contents: string
  export default contents
}

interface ImportMeta {
  glob<T>(
    pattern: string,
    options: { eager: true; query: '?raw'; import: 'default' }
  ): Record<string, T>
}
