# ChatGPT Export Browser Bookmarklet

Export a ChatGPT conversation to Markdown using a browser bookmark. No extension, account setup, external service or runtime downloads are needed.

Originally forked from [Ramiro Gómez’s ChatGPT Export](https://github.com/yaph/chatgpt-export). The exporter has since been substantially rewritten for long conversations and richer ChatGPT responses.

## Install or update

1. Open [`dist/gpt2md.bookmarklet.js`](dist/gpt2md.bookmarklet.js). On GitHub, click **Raw**.
2. Copy the **entire file**, starting with `javascript:`.
3. Create a browser bookmark, or edit your existing export bookmark, and paste the contents into its **URL / address** field.
4. Open a conversation on **chatgpt.com**, wait for the reply to finish, then click the bookmark.
5. In the export panel, choose **Copy Markdown** or **Download .md**.

Use a current desktop browser with JavaScript bookmarks enabled. The older `chat.openai.com` hostname is also recognised. If your browser removes the `javascript:` prefix when pasting, type that prefix back into the bookmark’s URL field.

The prebuilt bookmarklet is self-contained. Node.js and npm are needed only to change or rebuild it.

## Long conversations

Export the entire thread, even when older messages haven’t loaded in the browser window. **No scrolling to the top is needed.**

## Rich content

| Content | Markdown output |
| --- | --- |
| Normal replies | Original Markdown where available, including lists, links, tables and code fences |
| Code | Fenced code blocks; embedded backticks do not break the outer fence |
| Maths | Inline `$...$` and display `$$` delimiters, with one empty line before and after display maths; code examples remain untouched |
| Rendered SVG figures | Inline SVG markup; genuine SVG code examples keep their code fences |
| New structured replies | Their supplied Markdown fallback, with supported layout markup removed |
| Source citations | Links when source metadata is available; labelled placeholders otherwise |
| Charts with structured data | A Markdown data table; other supported chart payloads become fenced source data |
| Images, audio, video and attachments | Labels or existing links; media files are not downloaded or embedded |
| Canvas documents | A reference to the Canvas event; export the current document from Canvas separately |
| Other interactive elements | Available text and labelled placeholders; behaviour cannot be preserved in Markdown |

The exported Markdown includes notes at the top about any content that could not be fully rendered.

## Output format

- The document starts with `# <conversation title>` and a link to the original conversation.
- Messages are labelled `# PROMPT n` and `# RESPONSE n`.

## Privacy

The bookmarklet uses your existing ChatGPT session. Your conversation is exported locally and is not sent to a third-party service.

## Local development

Use Node.js 22 or newer and npm:

```sh
npm ci
npm run build
npm test
```

Rebuild before testing after source changes. To install your changes, replace your bookmark’s URL with the contents of `dist/gpt2md.bookmarklet.js`.
