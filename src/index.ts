//
// florence, a framework for interacting with Last.fm
// Copyright (c) 2026 katelyn and contributors
// Licensed under GPLv3
//

import { log } from './log.js';

export const version = '2026.1211';

let last_page_type: { state?: string } = {};
let last_page_subpage: { state?: string } = {};

interface page {
	type: string;
	subpage: string;
	initial?: string;
	name: string;
	sister?: string;
	structure: {
		wrapper?: HTMLElement;
	},
	state: {
		error: boolean;
	},
	previous: {
		type: string;
		name: string;
		sister?: string;
	}
}

interface florence {
	page: page,
	on_head_load?: () => void;
	on_body_load?: () => void;
	on_mutation?: () => void;
	on_page_change?: (main_content: HTMLElement) => void;
	on_subpage_change?: () => void;
	on_error?: (e: Error) => void;
	on_dedicated_page?: (type: '503' | 'now') => void;
}

const EXCLUDE_NODE_NAMES = [
	'clipPath',
	'g',
	'mask',
	'iframe',
	'desc',
	'defs',
	'text',
	'rect',
	'#text',
	'select',
	'option',
	'input'
];

export default function florence({
	page,
	on_head_load,
	on_body_load,
	on_mutation,
	on_page_change,
	on_subpage_change,
	on_error,
	on_dedicated_page
}: florence) {
	let abort_loading = false;
	let continue_loop = true;

	log(`starting florence ${version}`, 'load', 'info', {
		page,
		on_head_load,
		on_body_load,
		on_mutation,
		on_page_change,
		on_subpage_change,
		on_error,
		on_dedicated_page
	});

	const headObserver = new MutationObserver(() => {
		on_head();

		headObserver.disconnect();
	});

	function on_head() {
		if (!document.head) return false;

		const split = window.location.pathname.split('/');
		const length = split.length - 1;

		// we check for the existence of last.fm playback
		// and if so abort immediately to avoid issues
		// the same is done with /pro pages to allow purchases
		if ((split[length] == 'playback' && split[length - 3] == 'listening-report') || (split[0] == 'pro' || (split[1] == 'pro'))) {
			headObserver.disconnect();
			abort_loading = true;
			return true;
		}

		document.documentElement.classList.add('florence-supports-loading');
		if (on_head_load) on_head_load();

		return true;
	}

	if (!on_head()) {
		headObserver.observe(document.documentElement, {
			childList: true
		});
	}

	const preObserver = new MutationObserver((mutations) => {
		if (abort_loading) {
			preObserver.disconnect();
			return;
		}

		log('awaiting a body element', 'load', 'info', { mutations });
		if (!document.body) return;

		log(`located: ${JSON.stringify(document.body.classList)}`, 'load');
		document.body.classList.add('florence');

		const skin = document.body.querySelector('.adaptive-skin-container');
		const foot = document.body.querySelector('.footer')

		log('here is the current situation', 'load', 'info', { skin, foot });

		if (skin && foot) {
			log('found adaptive skin & footer, proceeding to main', 'load');
			preObserver.disconnect();
			main();

			return;
		} else if (
			document.body.querySelector(':scope > .container') ||
			document.body.classList.contains('namespace--user_now')
		) {
			log('presumed to be a dedicated page', 'load');
			preObserver.disconnect();

			// error 503 or other page
			document.body.classList.add('florence-loaded');

			if (document.body.querySelector(':scope > .container')) {
				log('detected as 503', 'load');
				on_dedicated_page?.('503');
			} else if (document.body.classList.contains('namespace--user_now')) {
				log('detected as now', 'load');
				on_dedicated_page?.('now');
			}

			return;
		}

		log('no outcome from this round', 'load');
	});

	preObserver.observe(document.documentElement, {
		childList: true,
		subtree: true
	});

	function main() {
		log('main thread starting', 'page', 'info', {
			document,
			body: document.body
		});
		const perfStart = performance.now();

		try {
			on_body_load?.();

			// last.fm is a single page application
			const observer = new MutationObserver((mutations) => {
				if (!continue_loop) {
					observer.disconnect();
					return;
				}

				// skip tooltip or #text events
				const ignorable = mutations.every(mutation => {
					const nodes = [...mutation.addedNodes, ...mutation.removedNodes].filter(node => (
						node.nodeType != Node.TEXT_NODE && !EXCLUDE_NODE_NAMES.includes(node.nodeName) && !(node instanceof Element && (node as HTMLElement).hasAttribute('data-florence-exclude'))
					));

					return nodes.length == 0 || nodes.every(node => (
						(node as HTMLElement).className == 'tippy-box'
					));
				});

				if (ignorable) return;

				log('loop', 'mutation', 'log', { mutations: mutations });

				schedule(observer);
			});

			observer.observe(document.body, {
				childList: true,
				subtree: true
			});
			schedule(observer);

			const perfEnd = performance.now();
			log(
				`finished in ${(perfEnd - perfStart) / 1000} seconds`,
				'load'
			);
		} catch (e) {
			continue_loop = false;
			log(`florence ran into an error`, 'load', 'error', { e });
			on_error?.(e as Error);
		}
	}

	let running = false;
	let scheduled = false;

	function schedule(observer: MutationObserver) {
		if (running || scheduled) return;

		scheduled = true;
		log('scheduled response to loop', 'load');

		queueMicrotask(() => {
			scheduled = false;
			flow(observer);
		});
	}

	function flow(observer: MutationObserver) {
		if (running) return;
		running = true;

		try {
			const perfStart = performance.now();
			assignPage();

			if (page.state.error) return;

			on_mutation?.();

			const perfEnd = performance.now();
			log(`finished in ${(perfEnd - perfStart) / 1000} seconds`, 'loop');
		} catch (e) {
			log('flow error', 'loop', 'error', { e });
			observer?.disconnect();
			on_error?.(e as Error);
		} finally {
			running = false;
		}
	}

	function assignPage() {
		document.documentElement.classList.add('florence-supports-loading');
		if (!page.structure.wrapper)
			page.structure.wrapper = document.body.querySelector('.main-content') as HTMLElement;

		const main_content = page.structure.wrapper!.querySelector(':scope > :last-child:not([data-florence])') as HTMLElement;
		if (main_content) {
			assignPageType();

			on_page_change?.(main_content);

			main_content.setAttribute('data-florence', 'true');
		} else {
			assignPageSub();
		}

		document.body.classList.add('florence-loaded');
	}

	function assignPageType() {
		page.previous = {
			type: page.type,
			name: page.name
		}

		const namespace = [...document.body.classList].find(c => c.startsWith('namespace'));
		if (!namespace) return;

		page.initial = namespace.replace('namespace--', '');
		let page_split = page.initial.split('_');

		page.type = page_split[0];
		if (page.type == 'music') {
			page.type = page_split[1];
		}

		if (page.type != last_page_type.state) {
			last_page_type.state = page.type;
			log(page.type, 'page');
		}

		assignPageSub();
	}

	function assignPageSub() {
		page.subpage = page.initial!
			.replace(page.type, '')
			.replace('_', '')
			.replace('music_', '')
			.replace('festival_', 'event_');

		if (last_page_subpage.state != page.subpage) {
			last_page_subpage.state = page.subpage;
			log(`subpage of ${page.subpage}`, 'page');

			on_subpage_change?.();
		}
	}
}
