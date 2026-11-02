const turnSelector = '[data-testid^="conversation-turn-"], section[data-turn], article[data-turn]';
const messageSelector = '[data-message-author-role], [data-chatgpt-selection-message-id], [data-user-message-bubble]';
const all = (root, selector) => Array.from(root.querySelectorAll(selector));

function isShown(node) {
    for (let current = node; current?.nodeType === 1; current = current.parentElement) {
        if (current.hidden || current.getAttribute('aria-hidden') === 'true') return false;
        const style = current.ownerDocument.defaultView?.getComputedStyle(current);
        if (style?.display === 'none' || style?.visibility === 'hidden') return false;
    }
    return true;
}

export function mountedTurns(document) {
    // SPA navigation can leave an earlier, hidden <main> in the document.
    let nodes = all(document, turnSelector);
    if (!nodes.length) nodes = all(document, messageSelector);
    const candidates = new Set(nodes);
    return nodes.filter((node) => {
        for (let parent = node.parentElement; parent; parent = parent.parentElement) {
            if (candidates.has(parent)) return false;
        }
        return isShown(node);
    }).map((node) => {
        const message = node.matches('[data-message-author-role]') ? node : node.querySelector('[data-message-author-role]');
        const role = message?.getAttribute('data-message-author-role') || node.getAttribute('data-turn')
            || (node.matches('[data-user-message-bubble]') || node.querySelector('[data-user-message-bubble]') ? 'user' : 'assistant');
        const identity = node.matches('[data-chatgpt-selection-message-id]') ? node : node.querySelector('[data-chatgpt-selection-message-id]');
        const id = message?.getAttribute('data-message-id') || identity?.getAttribute('data-chatgpt-selection-message-id')
            || node.getAttribute('data-message-id');
        return { node, role, id, turnId: node.getAttribute('data-testid') || node.id };
    }).filter(({ role }) => ['user', 'assistant'].includes(role));
}

// Read already-rendered figures as optional enrichment. Never scroll or collect transcript text.
export function mountedSvgFigures(turns) {
    const figures = new Map();
    for (const { node, id, role } of turns) {
        if (!id || role !== 'assistant') continue;
        const markup = all(node, 'svg').filter((svg) => !svg.closest('pre,code') && isShown(svg)).map((svg) => svg.outerHTML);
        if (markup.length) figures.set(id, markup);
    }
    return figures;
}
