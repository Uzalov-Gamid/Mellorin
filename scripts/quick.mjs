import { spawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'

const started = performance.now()
const jobs = [
  ['types', 'node_modules/typescript/bin/tsc', '--noEmit'],
  ['domain', 'node_modules/vitest/vitest.mjs', 'run', ...process.argv.slice(2)],
]
const results = await Promise.all(
  jobs.map(
    ([name, ...args]) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, args, { stdio: 'inherit' })
        child.on('error', () => resolve(false))
        child.on('exit', (code) => {
          console.log(
            `${name} ${code === 0 ? 'passed' : 'failed'} in ${Math.round(performance.now() - started)} ms`,
          )
          resolve(code === 0)
        })
      }),
  ),
)
if (results.includes(false)) process.exitCode = 1
