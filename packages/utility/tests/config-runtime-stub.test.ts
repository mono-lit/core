import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getMonoConfig } from '../src/composables/config-node'

/**
 * `getMonoConfig` swaps `@mono-lit/devextreme` for an inert stub (RUNTIME_STUBS in
 * config-node.ts): app configs only store its classes for the browser, and loading
 * the real package through jiti cost ~1 s per config, which made Nuxt modules
 * that read configs at setup report as slow.
 *
 * The real package still resolves in this workspace (utility peers on it), so a
 * successful load proves nothing. The tests tell the two apart by
 * `DataSource.prototype.load`, which only the real DevExtreme class has.
 */

const isRealDataSource = (cls: any): boolean => typeof cls?.prototype?.load === 'function'

let dir: string

const write = (rel: string, body: string): void => {
    const file = path.join(dir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, body)
}

/** An app config shaped like the real ones: the classes are stored, never constructed. */
function scaffoldAppConfig(): void {
    write(
        'mono.config.ts',
        `import { DataSource, ODataStore, CustomStore, ArrayStore, config } from '@mono-lit/devextreme'
export default {
  name: 'stub-app',
  type: 'vue',
  apps: [],
  menu: [{ title: 'Home', url: '/home' }],
  fetching: { dataSource: DataSource, oDataStore: ODataStore, customStore: CustomStore, arrayStore: ArrayStore, config },
}
`,
    )
}

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mono-runtime-stub-'))
})

afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
})

describe('getMonoConfig: runtime-only imports are stubbed', () => {
    it('loads a config importing @mono-lit/devextreme through the stub', async () => {
        scaffoldAppConfig()

        const config = await getMonoConfig({ cwd: dir }) as any

        expect(config.name).toBe('stub-app')
        expect(config.menu).toEqual([{ title: 'Home', url: '/home' }])
        // Every named export the real package has is present, as a function.
        for (const key of ['dataSource', 'oDataStore', 'customStore', 'arrayStore', 'config']) {
            expect(typeof config.fetching[key]).toBe('function')
        }
        expect(isRealDataSource(config.fetching.dataSource)).toBe(false)
    })

    it('keeps the caller\'s own jiti aliases working alongside the stub', async () => {
        write('shared/menu.ts', `export const menu = [{ title: 'Shared' }]\n`)
        write(
            'mono.config.ts',
            `import { DataSource } from '@mono-lit/devextreme'
import { menu } from '@shared/menu'
export default { name: 'stub-app', apps: [], menu, fetching: { dataSource: DataSource } }
`,
        )

        const config = await getMonoConfig({
            cwd: dir,
            jitiOptions: { alias: { '@shared': path.join(dir, 'shared') } },
        }) as any

        expect(config.menu).toEqual([{ title: 'Shared' }])
        expect(typeof config.fetching.dataSource).toBe('function')
        expect(isRealDataSource(config.fetching.dataSource)).toBe(false)
    })

    it('lets a caller alias for the same specifier win over the stub', async () => {
        write('my-dx.mjs', `export class DataSource { static mine = true }\n`)
        write(
            'mono.config.ts',
            `import { DataSource } from '@mono-lit/devextreme'
export default { name: 'stub-app', apps: [], fetching: { dataSource: DataSource } }
`,
        )

        const config = await getMonoConfig({
            cwd: dir,
            jitiOptions: { alias: { '@mono-lit/devextreme': path.join(dir, 'my-dx.mjs') } },
        }) as any

        expect(config.fetching.dataSource.mine).toBe(true)
    })

    it('with `stubRuntimeDeps: false` loads the real package', async () => {
        scaffoldAppConfig()

        const config = await getMonoConfig({ cwd: dir, stubRuntimeDeps: false }) as any

        expect(isRealDataSource(config.fetching.dataSource)).toBe(true)
    })
})
