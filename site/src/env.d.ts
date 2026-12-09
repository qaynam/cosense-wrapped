// tsc は .astro を読めない (読むのは astro check)。.ts から import する .astro は、ここで形だけを伝える。
declare module "*.astro" {
  const component: (props: Record<string, unknown>) => unknown
  export default component
}
