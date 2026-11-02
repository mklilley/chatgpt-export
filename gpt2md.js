import { fetchConversation, parseConversation } from './src/conversation.js';
import { mountedTurns, mountedSvgFigures } from './src/dom.js';
import { renderMarkdown } from './src/markdown.js';

// A second click reopens the existing controls instead of starting competing exports.
const panelId = 'gpt2md-export';
const existing = document.getElementById(panelId);
if (existing) existing.shadowRoot?.querySelector('button')?.focus();
else if (!['chatgpt.com', 'chat.openai.com'].includes(location.hostname)) {
    alert('Open a conversation on chatgpt.com, then click the Markdown export bookmark.');
} else {
    startExport();
}

function startExport() {
    const originalUrl = location.href;
    const controller = new AbortController();
    const host = document.createElement('div');
    host.id = panelId;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>
        :host { all: initial; position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; color-scheme: light; }
        section { box-sizing: border-box; width: min(390px, calc(100vw - 40px)); max-height: calc(100vh - 40px); overflow: auto; padding: 20px; border: 1px solid #bbb;
            border-radius: 12px; background: #fff; color: #17211d; box-shadow: 0 6px 30px #0003; font: 14px/1.5 system-ui, sans-serif; }
        h2 { margin: 0 0 10px; font-size: 18px; } p { margin: 10px 0; white-space: pre-line; }
        .actions { display: flex; gap: 8px; flex-wrap: wrap; } button { font: inherit; cursor: pointer; padding: 7px 11px;
            border: 1px solid #aaa; border-radius: 6px; background: #f3f5f4; color: #17211d; } button:focus-visible { outline: 2px solid #087a56; }
        button:disabled { opacity: .5; cursor: wait; } .close { float: right; }
        textarea { box-sizing: border-box; width: 100%; height: 140px; font: 12px/1.4 monospace; margin: 10px 0; }
    </style><section role="dialog" aria-label="Export Markdown">
        <button class="close" type="button" aria-label="Close export">Close</button>
        <h2>Export Markdown</h2><p role="status" aria-live="polite"></p><div class="actions"></div>
    </section>`;
    document.body.appendChild(host);
    const status = shadow.querySelector('[role="status"]');
    const actions = shadow.querySelector('.actions');
    const close = shadow.querySelector('.close');
    const previousFocus = document.activeElement;
    const dispose = () => { controller.abort(); host.remove(); previousFocus?.focus(); };
    close.addEventListener('click', dispose);
    shadow.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') { event.stopPropagation(); dispose(); }
    });
    close.focus();
    const button = (name, handler) => {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = name;
        element.addEventListener('click', handler);
        actions.appendChild(element);
        return element;
    };
    const showError = (error) => {
        if (controller.signal.aborted) return;
        actions.replaceChildren();
        status.textContent = `Export failed.\n\n${error.message || 'The saved conversation could not be read.'}\n\nClose this panel and try again.`;
    };
    const checkPage = () => {
        controller.signal.throwIfAborted();
        if (location.href !== originalUrl) throw new Error('The conversation changed. Close this panel and run the bookmarklet again.');
    };
    const ready = (conversation) => {
        checkPage();
        if (!conversation.messages.length) throw new Error('No conversation messages were found. Open a chat and try again.');
        const markdown = renderMarkdown(conversation);
        const count = `${conversation.messages.length} message${conversation.messages.length === 1 ? '' : 's'}`;
        status.textContent = `${count} ready.`;
        actions.replaceChildren();
        button('Copy Markdown', async () => {
            try {
                await navigator.clipboard.writeText(markdown);
                status.textContent = `Copied ${count} to clipboard.`;
            } catch {
                status.textContent = `Clipboard access was blocked. Download the file or copy the text below.\n${count} ready.`;
                let textarea = shadow.querySelector('textarea');
                if (!textarea) {
                    textarea = document.createElement('textarea');
                    textarea.readOnly = true;
                    textarea.setAttribute('aria-label', 'Exported Markdown');
                    actions.before(textarea);
                }
                textarea.value = markdown;
                textarea.focus();
                textarea.select();
            }
        });
        button('Download .md', () => {
            const anchor = document.createElement('a');
            const filename = (conversation.title || document.title || 'ChatGPT conversation')
                .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').slice(0, 160) || 'ChatGPT conversation';
            anchor.download = `${filename}.md`;
            const blobUrl = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
            anchor.href = blobUrl;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
            status.textContent = `Download started: ${count}.`;
        });
    };
    if (document.querySelector('[data-testid="stop-button"],button[aria-label="Stop generating"]')) {
        status.textContent = 'Wait for ChatGPT to finish responding, then close this panel and run the bookmarklet again.';
        return;
    }
    status.textContent = 'Reading the saved conversation…';
    // Read IDs from the current visible workspace, never React internals or hidden chats.
    const turns = mountedTurns(document);
    const visibleIds = turns.map((turn) => turn.id).filter(Boolean);
    const renderedSvgs = mountedSvgFigures(turns);
    fetchConversation(originalUrl, { signal: controller.signal })
        .then((data) => {
            checkPage();
            // Figures can finish rendering while the saved conversation is being fetched.
            for (const [id, figures] of mountedSvgFigures(mountedTurns(document))) {
                renderedSvgs.set(id, [...(renderedSvgs.get(id) || []), ...figures]);
            }
            ready(parseConversation(data, { visibleIds, url: originalUrl, renderedSvgs }));
        })
        .catch(showError);
}
