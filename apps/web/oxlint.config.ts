import { defineConfig } from 'oxlint'
import core from 'ultracite/oxlint/core'
import react from 'ultracite/oxlint/react'
import tanstack from 'ultracite/oxlint/tanstack'
import vitest from 'ultracite/oxlint/vitest'
export default defineConfig({
 extends:[core,react,tanstack,vitest],
 jsPlugins:['@shadcn/lint'],
 ignorePatterns:[...core.ignorePatterns,'src/components/ui/**','.output/**','.tanstack/**','test-results/**'],
 rules:{
  'shadcn/no-restyle':['error',{allow:['layout']}],
  'shadcn/no-raw-colors':'error',
  'shadcn/no-arbitrary-values':['error',{allow:['layout']}],
  'shadcn/no-inline-styles':'error',
  'shadcn/require-static-classes':'error',
 },
})
