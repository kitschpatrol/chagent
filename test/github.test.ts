import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type * as processModule from '../src/lib/process'
import type {
	AgentAdapter,
	Evidence,
	GenerationRequest,
	ReleaseRequest,
	Repository,
} from '../src/lib/types'
import { resolveConfig } from '../src/lib/config'
import { enrichWithGithub } from '../src/lib/evidence'
import { generateChangelog } from '../src/lib/generate'
import { generateReleases } from '../src/lib/jobs'
import { git, runCommand } from '../src/lib/process'
import { createRepository, describeReleases } from './helpers'

vi.mock('../src/lib/process', async (importOriginal) => ({
	...(await importOriginal<typeof processModule>()),
	runCommand: vi.fn(),
}))

const repository: Repository = {
	gitDirectory: '/example/.git',
	github: 'owner/example',
	head: 'head',
	packages: [],
	root: '/example',
	rootPackage: { directory: '.', name: 'example' },
	tags: [],
}

function commit(id: string, message = `Improve ${id}.`): Evidence {
	return { id, kind: 'commit', text: message }
}

function issue(number: number, login = 'alice', authorAssociation = 'NONE', type = 'User') {
	return {
		author: { login, type, url: `https://github.com/${login}` },
		authorAssociation,
		number,
		title: `Report ${number}.`,
		url: `https://github.com/owner/example/issues/${number}`,
	}
}

function connection(number: number, cursor?: string, closes: unknown[] = []) {
	return {
		associatedPullRequests: {
			nodes: [
				{
					body: 'Implementation details.',
					closingIssuesReferences: { nodes: closes },
					mergedAt: '2026-01-01',
					number,
					title: 'Improve behavior.',
					url: `https://github.com/owner/example/pull/${number}`,
				},
			],
			pageInfo: { endCursor: cursor ?? 'end', hasNextPage: cursor !== undefined },
		},
	}
}

function response(entries: Record<string, unknown>) {
	return { code: 0, stderr: '', stdout: JSON.stringify({ data: { repository: entries } }) }
}

function issueEvidence(evidence: Evidence[]) {
	return evidence
		.filter((item) => item.kind === 'issue')
		.map(({ commits, id, text }) => ({
			commits,
			id,
			...(JSON.parse(text) as Record<string, unknown>),
		}))
}

function queries(): string[] {
	return vi
		.mocked(runCommand)
		.mock.calls.map(
			(call) => z.object({ query: z.string() }).parse(JSON.parse(call[2]!.input!)).query,
		)
}

beforeEach(() => {
	vi.mocked(runCommand).mockReset()
})

describe('batched GitHub enrichment', () => {
	it('looks up unique commits in batches and retains every association for a shared PR', async () => {
		const commits = Array.from({ length: 26 }, (_, index) => commit(`commit-${index}`))
		vi.mocked(runCommand)
			.mockResolvedValueOnce(
				response(
					Object.fromEntries(commits.slice(0, 25).map((_, index) => [`c${index}`, connection(42)])),
				),
			)
			.mockResolvedValueOnce(response({ c0: connection(42) }))
		const diagnostics: string[] = []
		const result = await enrichWithGithub(repository, [...commits, commits[0]!], diagnostics)
		expect(runCommand).toHaveBeenCalledTimes(2)
		expect(queries()[0]?.match(/object\(oid:/gv)).toHaveLength(25)
		expect(queries()[1]?.match(/object\(oid:/gv)).toHaveLength(1)
		expect(queries().some((query) => query.includes('releases'))).toBe(false)
		const pulls = result.filter((item) => item.kind === 'pull-request')
		expect(pulls).toHaveLength(1)
		expect(pulls[0]?.commits).toEqual(commits.map((item) => item.id))
		expect(diagnostics).toEqual([])
	})

	it('skips local commits and unmerged PRs without losing merged PRs', async () => {
		vi.mocked(runCommand).mockResolvedValue({
			code: 0,
			stderr: '',
			stdout: `{"data":{"repository":{
			"c0":null,
			"c1":{"associatedPullRequests":{"nodes":[null,{"number":1,"title":"Open","body":"","url":"https://github.com/owner/example/pull/1","mergedAt":null,"closingIssuesReferences":{"nodes":[${JSON.stringify(issue(9))}]}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}},
			"c2":${JSON.stringify(connection(2))}
		}}}`,
		})
		const diagnostics: string[] = []
		const result = await enrichWithGithub(
			repository,
			[commit('local'), commit('open'), commit('merged')],
			diagnostics,
		)
		expect(result.filter((item) => item.kind === 'pull-request').map((item) => item.id)).toEqual([
			'pr:2',
		])
		expect(issueEvidence(result)).toEqual([])
		expect(diagnostics).toEqual([])
	})

	it('follows association pagination without repeating completed commits', async () => {
		vi.mocked(runCommand)
			.mockResolvedValueOnce(response({ c0: connection(1, 'next'), c1: connection(2) }))
			.mockResolvedValueOnce(response({ c0: connection(3) }))
		const result = await enrichWithGithub(repository, [commit('first'), commit('second')], [])
		expect(result.filter((item) => item.kind === 'pull-request').map((item) => item.id)).toEqual([
			'pr:1',
			'pr:2',
			'pr:3',
		])
		expect(queries()[1]).toContain('after: "next"')
		expect(queries()[1]).not.toContain('second')
	})

	it('falls back to Git when GitHub is unavailable and propagates cancellation', async () => {
		vi.mocked(runCommand).mockRejectedValue(new Error('GitHub is unavailable.'))
		const evidence = [commit('first')]
		const diagnostics: string[] = []
		expect(await enrichWithGithub(repository, evidence, diagnostics)).toEqual(evidence)
		expect(diagnostics[0]).toContain('using Git evidence')
		const controller = new AbortController()
		controller.abort()
		await expect(
			enrichWithGithub(repository, evidence, diagnostics, controller.signal),
		).rejects.toThrow()
		expect(runCommand).toHaveBeenCalledOnce()
	})

	it('credits third-party reporters of the issues a PR closes, but not maintainers or bots', async () => {
		const elsewhere = { ...issue(3), url: 'https://github.com/owner/other/issues/3' }
		const deleted: unknown = JSON.parse(
			'{"author":null,"authorAssociation":"NONE","number":7,"title":"Report 7.","url":"https://github.com/owner/example/issues/7"}',
		)
		vi.mocked(runCommand).mockResolvedValueOnce(
			response({
				c0: connection(10, undefined, [
					issue(1),
					issue(2, 'owner', 'OWNER'),
					elsewhere,
					issue(4, 'colleague', 'MEMBER'),
					issue(5, 'helper', 'COLLABORATOR'),
					issue(6, 'dependabot', 'NONE', 'Bot'),
					deleted,
				]),
				c1: connection(10, undefined, [issue(1)]),
			}),
		)
		const result = await enrichWithGithub(repository, [commit('first'), commit('second')], [])
		expect(queries()[0]).toContain('closingIssuesReferences')
		expect(issueEvidence(result)).toEqual([
			{
				commits: ['first', 'second'],
				id: 'issue:1',
				number: 1,
				reporter: { login: 'alice', url: 'https://github.com/alice' },
				title: 'Report 1.',
				url: 'https://github.com/owner/example/issues/1',
			},
			...[2, 4, 5, 6, 7].map((number) => ({
				commits: ['first'],
				id: `issue:${number}`,
				number,
				title: `Report ${number}.`,
				url: `https://github.com/owner/example/issues/${number}`,
			})),
		])
		const pull = result.find((item) => item.kind === 'pull-request')
		expect(pull?.text).not.toContain('closingIssuesReferences')
	})

	it('looks up issues that commit messages mention, apart from known PRs and other repositories', async () => {
		vi.mocked(runCommand)
			.mockResolvedValueOnce(response({ c0: connection(12) }))
			.mockResolvedValueOnce({
				code: 1,
				stderr: 'gh: Could not resolve to an issue or pull request with the number of 404.\n',
				stdout: `{"data":{"repository":{
				"i7":${JSON.stringify({ ...issue(7, 'bob'), kind: 'Issue' })},
				"i8":{"kind":"PullRequest"},
				"i404":null
			}},"errors":[{"type":"NOT_FOUND","path":["repository","i404"]}]}`,
			})
		const diagnostics: string[] = []
		const result = await enrichWithGithub(
			repository,
			[
				commit('squashed', 'Fix export (#12)\n\nFixes #7 and #7 again.\nFiles: notes/#99.md'),
				commit('direct', 'Preserve spaces. Closes #7, see #8, #404, other/repository#5, and a#6.'),
				commit('plain', 'Use color #123abc and section #.'),
			],
			diagnostics,
		)
		expect(runCommand).toHaveBeenCalledTimes(2)
		expect(queries()[1]?.match(/issueOrPullRequest\(number: \d+\)/gv)).toEqual([
			'issueOrPullRequest(number: 7)',
			'issueOrPullRequest(number: 8)',
			'issueOrPullRequest(number: 404)',
		])
		expect(issueEvidence(result)).toEqual([
			{
				commits: ['squashed', 'direct'],
				id: 'issue:7',
				number: 7,
				reporter: { login: 'bob', url: 'https://github.com/bob' },
				title: 'Report 7.',
				url: 'https://github.com/owner/example/issues/7',
			},
		])
		expect(diagnostics).toEqual([])
	})

	it('batches issue lookups and merges a mention with a closing PR', async () => {
		const mentions = Array.from({ length: 26 }, (_, index) => `#${index + 1}`).join(' ')
		vi.mocked(runCommand)
			.mockResolvedValueOnce(response({ c0: connection(100, undefined, [issue(1)]) }))
			.mockResolvedValueOnce(response({ i1: { ...issue(1), kind: 'Issue' } }))
			.mockResolvedValueOnce(response({ i26: { ...issue(26), kind: 'Issue' } }))
		const result = await enrichWithGithub(
			repository,
			[commit('merged'), commit('direct', `Close ${mentions}.`)],
			[],
		)
		expect(queries()[1]?.match(/issueOrPullRequest/gv)).toHaveLength(25)
		expect(queries()[2]?.match(/issueOrPullRequest/gv)).toHaveLength(1)
		expect(issueEvidence(result).map(({ commits, id }) => ({ commits, id }))).toEqual([
			{ commits: ['merged', 'direct'], id: 'issue:1' },
			{ commits: ['direct'], id: 'issue:26' },
		])
	})

	it('keeps PRs and reports a diagnostic when an issue lookup fails', async () => {
		vi.mocked(runCommand)
			.mockResolvedValueOnce(response({ c0: connection(1) }))
			.mockResolvedValueOnce({ code: 1, stderr: 'gh: rate limited\n', stdout: '' })
		const diagnostics: string[] = []
		const result = await enrichWithGithub(repository, [commit('first', 'Fixes #2.')], diagnostics)
		expect(result.map((item) => item.id)).toEqual(['first', 'pr:1'])
		expect(diagnostics).toEqual([
			'GitHub enrichment unavailable; using Git evidence. gh failed (1): gh: rate limited',
		])
	})

	it('rejects an issue lookup that succeeds with an unexpected response', async () => {
		vi.mocked(runCommand)
			.mockResolvedValueOnce(response({}))
			.mockResolvedValueOnce(response({ i2: { kind: 'Issue', number: 2 } }))
		const diagnostics: string[] = []
		const result = await enrichWithGithub(repository, [commit('first', 'Fixes #2.')], diagnostics)
		expect(result.map((item) => item.id)).toEqual(['first'])
		expect(diagnostics[0]).toContain('using Git evidence')
	})

	it('skips PR lookups once release dates show GitHub is unavailable', async () => {
		vi.mocked(runCommand).mockRejectedValue(new Error('GitHub is unavailable.'))
		const root = await createRepository()
		await git(root, ['tag', 'v1.0.0'])
		await git(root, ['remote', 'add', 'origin', 'https://github.com/owner/example.git'])
		const plan = await generateChangelog({
			agent: {
				async generate(request) {
					await Promise.resolve()
					return describeReleases(request)
				},
				name: 'fixture',
			},
			cwd: root,
		})
		expect(runCommand).toHaveBeenCalledOnce()
		expect(plan.diagnostics).toHaveLength(1)
		expect(plan.diagnostics[0]).toContain('using Git evidence')
	})

	it('deduplicates lookups across releases and scopes PR and issue evidence to associated commits', async () => {
		vi.mocked(runCommand).mockResolvedValue(
			response({ c0: connection(1, undefined, [issue(5)]), c1: connection(2) }),
		)
		const generate = vi.fn(async (request: GenerationRequest) => {
			await Promise.resolve()
			return { releases: request.releases.map((release) => ({ changes: [], id: release.id })) }
		})
		const agent: AgentAdapter = { generate, name: 'fixture' }
		const requests: ReleaseRequest[] = ['first', 'second', 'first'].map((id, index) => ({
			evidence: [commit(id)],
			existingEntries: '',
			id: `package-${index}@1.0.0`,
			initialRelease: false,
			mode: 'update',
			packageName: `package-${index}`,
			repository: { directory: '.', excludeDirectories: [], to: 'head' },
			scope: 'package',
			version: '1.0.0',
		}))
		await generateReleases(
			{
				agent,
				options: { ...resolveConfig(), cache: false, rebuild: false, releaseDirectory: '.' },
				plan: {
					checkpoints: [],
					diagnostics: [],
					files: [],
					head: 'head',
					releases: [],
					root: repository.root,
				},
				repository,
			},
			requests,
		)
		expect(runCommand).toHaveBeenCalledOnce()
		expect(queries()[0]?.match(/object\(oid:/gv)).toHaveLength(2)
		expect(generate).toHaveBeenCalledOnce()
		const { releases } = generate.mock.calls[0]![0]
		expect(
			releases.map((release) =>
				release.evidence.filter((item) => item.kind !== 'commit').map((item) => item.id),
			),
		).toEqual([['pr:1', 'issue:5'], ['pr:2'], ['pr:1', 'issue:5']])
	})
})
