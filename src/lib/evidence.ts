import path from 'node:path'
import { z } from 'zod'
import type { Evidence, PackageInfo, Release, Repository } from './types'
import { log } from './log'
import { git, readBlobs, runCommand } from './process'
import { isVersionOnlyEdit, localDate, LOCKFILE_PATH, manifestAt } from './repository'

const COMMIT_MARKER = '\u{1}'
const OUTPUT_DIRECTORY = /^(?:build|changelog|coverage|dist)(?:\/|$)/iv
const NEVER_SOURCE = /(?:^|\/)(?:changelog(?:\.md)?$|node_modules(?:\/|$))/iv
const FILES_LABEL = '\nFiles: '
/**
 * A bare `#123`, unlike `owner/repository#123`, names an issue or PR in this
 * repository.
 */
const ISSUE_REFERENCE = /(?<![\w\-.\/])#(\d{1,9})\b/gv
const ISSUE_PATH = /\/issues\/\d+$/v
const PULL_PATH = /\/pull\/\d+$/v
const GITHUB_BATCH_SIZE = 25
const ISSUE_FIELDS = 'number title url authorAssociation author { type: __typename login url }'
/** People who run the project, so their own issues need no credit. */
const MAINTAINER_ASSOCIATIONS = new Set(['COLLABORATOR', 'MEMBER', 'OWNER'])

/**
 * Changelogs are this tool's own output, installed dependencies are another
 * project's source, and lockfiles record resolved versions, not declared
 * dependency ranges. None of them is evidence of a change.
 */
function excluded(file: string): boolean {
	return LOCKFILE_PATH.test(file) || NEVER_SOURCE.test(file)
}

/**
 * Recognize directories at the top of a package that usually hold generated
 * output, so `packages/build` and `src/dist` remain source. Supplied commits
 * leave them out, but they still count as changes to research: only the agent
 * can tell a build artifact from a project whose source lives in `coverage`.
 */
function likelyGenerated(file: string, packages: PackageInfo[]): boolean {
	// Packages are sorted by directory, so the last match is the most deeply nested owner.
	const owner = packages.findLast(({ directory }) => file.startsWith(`${directory}/`))
	const relative = owner === undefined ? file : file.slice(owner.directory.length + 1)
	return OUTPUT_DIRECTORY.test(relative)
}

/**
 * A package's directory and, transitively, those of the workspace packages it
 * depends on at a ref.
 */
export async function packageScope(
	repository: Repository,
	pkg: PackageInfo,
	ref: string,
): Promise<string[]> {
	const directories = new Set([pkg.directory])
	const visit = async (current: PackageInfo) => {
		const manifest = await manifestAt(repository.root, current.directory, ref)
		const dependencies = Object.keys({
			...manifest?.dependencies,
			...manifest?.peerDependencies,
			...manifest?.optionalDependencies,
		})
		for (const name of dependencies) {
			const dependency = repository.packages.find((candidate) => candidate.name === name)
			if (!dependency || directories.has(dependency.directory)) {
				continue
			}

			directories.add(dependency.directory)
			await visit(dependency)
		}
	}

	await visit(pkg)
	return [...directories]
}

function isManifest(file: string): boolean {
	return path.posix.basename(file) === 'package.json'
}

function manifestObjects(files: string[], before: string, after: string): string[] {
	return files.flatMap((file) =>
		isManifest(file) ? [`${before}:${file}`, `${after}:${file}`] : [],
	)
}

function hasSourceChanges(files: string[], commit: string, blobs: Map<string, string>): boolean {
	return files.some(
		(file) =>
			!isManifest(file) ||
			!isVersionOnlyEdit(blobs.get(`${commit}^:${file}`), blobs.get(`${commit}:${file}`)),
	)
}

type CommitRecord = { files: string[]; id: string; message: string }

/** Read commits and their changed files from one process. */
async function commitsInRange(
	root: string,
	range: string,
	paths: string[],
): Promise<CommitRecord[]> {
	const output = await git(root, [
		'-c',
		'log.diffMerges=separate',
		'-c',
		'log.showRoot=true',
		'log',
		'--no-show-signature',
		'--no-renames',
		'-m',
		'--name-only',
		'-z',
		'--format=%x01%H%x00%B',
		range,
		'--',
		...paths,
	])
	// Each record is a marked ID, the message, then file names; merges repeat per parent.
	const commits = new Map<string, CommitRecord>()
	const tokens = output.split('\0')
	let current: CommitRecord | undefined
	for (let index = 0; index < tokens.length; index++) {
		const token = tokens[index]!
		if (token.startsWith(COMMIT_MARKER)) {
			const id = token.slice(COMMIT_MARKER.length)
			index += 1
			current = commits.get(id) ?? { files: [], id, message: tokens[index]!.trimEnd() }
			commits.set(id, current)
		} else if (current !== undefined && token !== '') {
			const file = token.startsWith('\n') ? token.slice(1) : token
			if (!current.files.includes(file)) {
				current.files.push(file)
			}
		}
	}

	return commits.values().toArray()
}

/**
 * Collect a release's starting evidence, or nothing when its range holds only
 * changelogs, lockfiles, and version bookkeeping.
 */
export async function collectEvidence(
	repository: Repository,
	pkg: PackageInfo,
	release: Release,
	excludeDirectories: string[] = [],
): Promise<Evidence[]> {
	const { packages, root } = repository
	// The root directory already contains every package it could depend on.
	const directories =
		pkg.directory === '.' ? ['.'] : await packageScope(repository, pkg, release.ref)
	const paths = [
		...directories.map((directory) => `:(literal)${directory}`),
		...excludeDirectories.map((directory) => `:(exclude,literal)${directory}`),
	]
	const range =
		release.previousRef === undefined ? release.ref : `${release.previousRef}..${release.ref}`
	const from = release.previousRef ?? (await git(root, ['hash-object', '-t', 'tree', '--stdin']))
	const changedOutput = await git(root, [
		'diff',
		'--no-ext-diff',
		'--no-textconv',
		'--name-only',
		'-z',
		'--no-renames',
		from,
		release.ref,
		'--',
		...paths,
	])
	const candidates = changedOutput.split('\0').filter((file) => file !== '' && !excluded(file))
	const rangeBlobs = await readBlobs(root, manifestObjects(candidates, from, release.ref))
	const changed = new Set(
		candidates.filter(
			(file) =>
				!isManifest(file) ||
				!isVersionOnlyEdit(
					rangeBlobs.get(`${from}:${file}`),
					rangeBlobs.get(`${release.ref}:${file}`),
				),
		),
	)
	if (changed.size === 0) {
		return []
	}

	const commits = await commitsInRange(root, range, paths)
	const sourceCommits = commits.map((item) => ({
		...item,
		files: item.files.filter((file) => !excluded(file) && !likelyGenerated(file, packages)),
	}))
	const commitBlobs = await readBlobs(
		root,
		sourceCommits.flatMap(({ files, id }) => manifestObjects(files, `${id}^`, id)),
	)
	const evidence: Evidence[] = [
		{
			id: `range:${from}..${release.ref}`,
			kind: 'range',
			text: `Research the complete Git range ${range} using git log, git diff, git show, and git ls-tree. The supplied commits are a starting point, not a complete description of changes. Follow the scope and exclusions in repository.`,
		},
	]
	for (const { files, id, message } of sourceCommits) {
		if (files.some((file) => changed.has(file)) && hasSourceChanges(files, id, commitBlobs)) {
			evidence.push({ id, kind: 'commit', text: `${message}${FILES_LABEL}${files.join(', ')}` })
		}
	}

	if (release.pending === true) {
		const file = path.posix.join(pkg.directory, 'package.json')
		const diff = await git(root, [
			'diff',
			'--no-ext-diff',
			'--no-textconv',
			repository.head,
			'--',
			`:(literal)${file}`,
		])
		if (diff !== '') {
			evidence.push({ id: `manifest:${file}`, kind: 'manifest', text: diff })
		}
	}

	return evidence
}

function githubUnavailable(error: unknown): string {
	return `GitHub enrichment unavailable; using Git evidence. ${error instanceof Error ? error.message : String(error)}`
}

/**
 * Read release dates only, keeping generated release bodies out of agent
 * inputs.
 *
 * @returns Whether GitHub could be reached, so later lookups can be skipped.
 */
export async function enrichReleaseDates(
	repository: Repository,
	diagnostics: string[],
	signal?: AbortSignal,
): Promise<boolean> {
	if (repository.github === undefined || repository.tags.length === 0) {
		return true
	}

	try {
		const result = await runCommand(
			'gh',
			[
				'api',
				'--paginate',
				`repos/${repository.github}/releases`,
				'--jq',
				'.[] | {tag_name, published_at, draft}',
			],
			{ cwd: repository.root, signal, timeoutMs: 15_000 },
		)
		for (const line of result.stdout.split('\n')) {
			if (line === '') {
				continue
			}

			const value: unknown = JSON.parse(line)
			if (
				typeof value !== 'object' ||
				value === null ||
				!('tag_name' in value) ||
				!('published_at' in value) ||
				typeof value.published_at !== 'string' ||
				!('draft' in value) ||
				value.draft !== false
			) {
				continue
			}

			const tag = repository.tags.find((item) => item.name === value.tag_name)
			if (tag && !Number.isNaN(Date.parse(value.published_at))) {
				tag.date = localDate(new Date(value.published_at))
			}
		}

		return true
	} catch (error) {
		signal?.throwIfAborted()
		diagnostics.push(githubUnavailable(error))
		return false
	}
}

const issueSchema = z.object({
	author: z.object({ login: z.string(), type: z.string(), url: z.string() }).nullable(),
	authorAssociation: z.string(),
	number: z.number(),
	title: z.string(),
	url: z.string(),
})

type Issue = z.infer<typeof issueSchema>

const associatedPullsSchema = z.object({
	data: z.object({
		repository: z.record(
			z.string(),
			z
				.object({
					associatedPullRequests: z.object({
						nodes: z.array(
							z
								.object({
									body: z.string(),
									closingIssuesReferences: z.object({ nodes: z.array(issueSchema.nullable()) }),
									mergedAt: z.string().nullable(),
									number: z.number(),
									title: z.string(),
									url: z.string(),
								})
								.nullable(),
						),
						pageInfo: z.object({ endCursor: z.string().nullable(), hasNextPage: z.boolean() }),
					}),
				})
				.nullable(),
		),
	}),
})

/** A number that commit messages mention can name an issue, a PR, or nothing. */
const mentionedIssuesSchema = z.object({
	data: z.object({
		repository: z.record(
			z.string(),
			z
				.discriminatedUnion('kind', [
					issueSchema.extend({ kind: z.literal('Issue') }),
					z.object({ kind: z.literal('PullRequest') }),
				])
				.nullable(),
		),
	}),
})

type PullLookup = { commit: string; cursor?: string }

/**
 * Record an issue and the commits that lead to it. Only a person outside the
 * project is named as its reporter: not a maintainer, a bot, or a deleted
 * account.
 */
function recordIssue(issues: Map<number, Evidence>, issue: Issue, commits: string[]): void {
	const { author, authorAssociation, number, title, url } = issue
	const reporter =
		author?.type === 'User' && !MAINTAINER_ASSOCIATIONS.has(authorAssociation)
			? { login: author.login, url: author.url }
			: undefined
	issues.set(number, {
		commits: [...new Set([...(issues.get(number)?.commits ?? []), ...commits])],
		id: `issue:${number}`,
		kind: 'issue',
		text: JSON.stringify({ number, reporter, title, url }),
	})
}

function recordPulls(
	pulls: Map<number, Evidence>,
	issues: Map<number, Evidence>,
	nodes: NonNullable<
		z.infer<typeof associatedPullsSchema>['data']['repository'][string]
	>['associatedPullRequests']['nodes'],
	commit: string,
): void {
	for (const pull of nodes) {
		if (typeof pull?.mergedAt !== 'string') {
			continue
		}

		const { closingIssuesReferences, ...details } = pull
		const repositoryUrl = pull.url.replace(PULL_PATH, '')
		const previous = pulls.get(pull.number)
		pulls.set(pull.number, {
			commits: [...new Set([...(previous?.commits ?? []), commit])],
			id: `pr:${pull.number}`,
			kind: 'pull-request',
			text: JSON.stringify(details),
		})
		for (const issue of closingIssuesReferences.nodes) {
			// A PR can also close an issue in another repository, where the same number means something else.
			if (issue?.url.replace(ISSUE_PATH, '') === repositoryUrl) {
				recordIssue(issues, issue, [commit])
			}
		}
	}
}

/**
 * Look up each commit's PRs and the issues they close. Pages are small because
 * GitHub's rate limit charges for every issue list a full page of PRs could
 * need; a commit with more PRs is paged through.
 */
async function associatedPulls(repository: Repository, batch: PullLookup[], signal?: AbortSignal) {
	const [owner, name] = repository.github!.split('/', 2)
	const fields = batch
		.map(
			(item, index) => `c${index}: object(oid: ${JSON.stringify(item.commit)}) {
		... on Commit { associatedPullRequests(first: 10${item.cursor === undefined ? '' : `, after: ${JSON.stringify(item.cursor)}`}) {
			nodes { number title body url mergedAt closingIssuesReferences(first: 10) { nodes { ${ISSUE_FIELDS} } } }
			pageInfo { hasNextPage endCursor }
		} }
	}`,
		)
		.join('\n')
	const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`
	const result = await runCommand('gh', ['api', 'graphql', '--input', '-'], {
		cwd: repository.root,
		input: JSON.stringify({ query, variables: { name, owner } }),
		signal,
		timeoutMs: 15_000,
	})
	return associatedPullsSchema.parse(JSON.parse(result.stdout)).data.repository
}

function mentionedNumbers(commit: Evidence): number[] {
	const end = commit.text.lastIndexOf(FILES_LABEL)
	const message = end === -1 ? commit.text : commit.text.slice(0, end)
	return message
		.matchAll(ISSUE_REFERENCE)
		.map((match) => Number(match[1]))
		.toArray()
}

/**
 * Look up which of the numbers that commit messages mention are issues. gh
 * exits with an error when any number names nothing, yet still prints the
 * issues it found.
 */
async function mentionedIssues(
	repository: Repository,
	numbers: number[],
	signal?: AbortSignal,
): Promise<Issue[]> {
	const [owner, name] = repository.github!.split('/', 2)
	const fields = numbers
		.map(
			(number) =>
				`i${number}: issueOrPullRequest(number: ${number}) { kind: __typename ... on Issue { ${ISSUE_FIELDS} } }`,
		)
		.join('\n')
	const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`
	const result = await runCommand('gh', ['api', 'graphql', '--input', '-'], {
		allowFailure: true,
		cwd: repository.root,
		input: JSON.stringify({ query, variables: { name, owner } }),
		signal,
		timeoutMs: 15_000,
	})
	try {
		const found = mentionedIssuesSchema.parse(JSON.parse(result.stdout)).data.repository
		return Object.values(found).filter((item) => item?.kind === 'Issue')
	} catch (error) {
		if (result.code === 0) {
			throw error
		}

		throw new Error(`gh failed (${result.code}): ${result.stderr.trim()}`, { cause: error })
	}
}

/** Record the issues that commit messages mention, such as "Fixes #123". */
async function recordMentionedIssues(
	repository: Repository,
	commits: Iterable<Evidence>,
	pulls: Map<number, Evidence>,
	issues: Map<number, Evidence>,
	signal?: AbortSignal,
): Promise<void> {
	const mentions = new Map<number, string[]>()
	for (const commit of commits) {
		for (const number of mentionedNumbers(commit)) {
			// Squashed and merged commits mention their own PR, which is already known.
			if (!pulls.has(number)) {
				mentions.set(number, [...(mentions.get(number) ?? []), commit.id])
			}
		}
	}

	const numbers = mentions.keys().toArray()
	while (numbers.length > 0) {
		signal?.throwIfAborted()
		const found = await mentionedIssues(repository, numbers.splice(0, GITHUB_BATCH_SIZE), signal)
		for (const issue of found) {
			recordIssue(issues, issue, mentions.get(issue.number)!)
		}
	}
}

/**
 * Add PRs, and the issues that PRs close or commit messages mention, in batches
 * of commits; release-note bodies are never requested.
 */
export async function enrichWithGithub(
	repository: Repository,
	evidence: Evidence[],
	diagnostics: string[],
	signal?: AbortSignal,
): Promise<Evidence[]> {
	if (repository.github === undefined) {
		return evidence
	}

	const pulls = new Map<number, Evidence>()
	const issues = new Map<number, Evidence>()
	const commits = new Map(
		evidence.filter((item) => item.kind === 'commit').map((item) => [item.id, item]),
	)
	const pending: PullLookup[] = Array.from(commits.keys(), (commit) => ({ commit }))
	try {
		while (pending.length > 0) {
			signal?.throwIfAborted()
			const batch = pending.splice(0, GITHUB_BATCH_SIZE)
			const result = await associatedPulls(repository, batch, signal)
			for (const [index, item] of batch.entries()) {
				const connection = result[`c${index}`]?.associatedPullRequests
				if (connection === undefined) {
					// Local release commits may not have been pushed to GitHub yet.
					continue
				}

				recordPulls(pulls, issues, connection.nodes, item.commit)

				if (connection.pageInfo.hasNextPage && connection.pageInfo.endCursor !== null) {
					pending.push({ commit: item.commit, cursor: connection.pageInfo.endCursor })
				}
			}
		}

		await recordMentionedIssues(repository, commits.values(), pulls, issues, signal)
	} catch (error) {
		signal?.throwIfAborted()
		diagnostics.push(githubUnavailable(error))
	}

	log.debug(
		`Found ${pulls.size} merged pull requests and ${issues.size} issues for ${commits.size} commits.`,
	)
	return [...evidence, ...pulls.values(), ...issues.values()]
}
