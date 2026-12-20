---
title: Component Reference
generated: true
generator: docs/kb/tools/generate-reference.mjs
source: packages/cre8-wc/mcp-manifest.json, packages/cre8-wc/react-manifest.json, packages/cre8-wc/a2ui/catalog.json
intents:
  - "which component should I use for X"
  - "what is the react name for a cre8 tag"
  - "is this component available to agents through a2ui"
---

# Component Reference

<!-- DO NOT EDIT BY HAND. Regenerate with: node docs/kb/tools/generate-reference.mjs -->

Every component in `@tmorrow/cre8-wc` v3.0.1, grouped by the
job it does. The **React** column is the `@tmorrow/cre8-react` wrapper name;
the **A2UI** column says whether an agent can emit the component through the
[A2UI catalog](../04-a2ui.md).

Start from the intent line under each heading, not from the component name — the
whole point of grouping this way is that you usually know the goal before you
know the tag.

> **The "What it is for" column is the component's own JSDoc**, reproduced from
> the manifest — descriptive prose written by component authors, not a checked
> API surface. Descriptions known to be wrong are corrected here in place, but
> treat the column as orientation rather than specification. For API facts use
> the generated pages below, which derive from schemas and source, not comments.

- Prose about *how these compose* lives in [Composition Patterns](../02-composition-patterns.md); about
  *how these are themed*, [Token Theming](../03-token-theming.md).
- Every declared prop, with types, enums, defaults, and attribute-vs-property
  kind: [props](props.md).
- What each component emits: [events](events.md). What it accepts as
  content: [content model](content-model.md). What you can style inside
  it: [parts](parts.md).
- Long-form usage guidance per component lives in
  `packages/cre8-wc/agent-docs/COMPONENTS.md` (~3.1k lines). Prefer the
  generated pages above for API facts — COMPONENTS.md carries known
  inaccuracies ([Provenance and drift](../07-research.md#provenance-and-drift)).

## Layout

> **Intent:** I need to place things on a page

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-band>` | `Cre8Band` | yes | A horizontal section with a subtle background and vertical padding that groups a run of page content. |
| `<cre8-card>` | `Cre8Card` | yes | A general container sectioned by slots: `header`, `footer`, and the default slot for body content. (Its JSDoc names a `body` slot; there is none — see 02-composition-patterns.) |
| `<cre8-container>` | `Cre8Container` | yes | `cre8-container` establishes a CSS containment context so anything slotted inside it - a `cre8-container-grid`, a `cre8-card`, plain markup - can be styled with `@container` queries against *this e... |
| `<cre8-container-grid>` | `Cre8ContainerGrid` | yes | `cre8-container-grid` is `cre8-grid`'s layout vocabulary - stacked to N-across patterns - keyed to this element's own rendered width via `@container` instead of the viewport via `@media`. |
| `<cre8-divider>` | `Cre8Divider` | yes | The divider component is a separator between sections of content or groups of items. |
| `<cre8-grid>` | `Cre8Grid` | yes | A responsive CSS grid for laying out repeated items, such as cards or features, in columns. |
| `<cre8-grid-item>` | `Cre8GridItem` | yes | One cell of a `cre8-grid`; it must be a direct child of `cre8-grid`. |
| `<cre8-hero>` | `Cre8Hero` | yes | A large banner for the top of a page: a background image (`imgSrc`, `imgAlt`) with a heading, text and calls to action laid over it. |
| `<cre8-layout>` | `Cre8Layout` | yes | A page layout grid that arranges `cre8-layout-section` columns: stacked on small screens, and a main column with a right-hand sidebar on large screens (`variant="left-sidebar"` puts the sidebar on ... |
| `<cre8-layout-container>` | `Cre8LayoutContainer` | yes | Constrains content to the site's maximum width, centers it and adds side padding. |
| `<cre8-layout-section>` | `Cre8LayoutSection` | yes | One column of a `cre8-layout`, such as the main column or the sidebar. |
| `<cre8-linelength-container>` | `Cre8LinelengthContainer` | yes | Limits its content to a comfortable reading line length (the `--cre8-l-linelength-width` token). |
| `<cre8-main>` | `Cre8Main` | yes | The page's main content region, rendered as a `<main>` landmark; use one per page, between `cre8-header` and `cre8-footer`. |
| `<cre8-section>` | `Cre8Section` | yes | The section component acts as a block level HTML element that takes a 'headline' property that renders the section's heading which wraps around any HTML template that is found under this heading in... |

## Typography

> **Intent:** I need to set text and headings

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-heading>` | `Cre8Heading` | yes | HTML headings are titles or subtitles that you want to display on a webpage. |
| `<cre8-text-link>` | `Cre8TextLink` | yes | An inline text link (an anchor to `href`) for use within or beside running text, such as in a paragraph, list item, breadcrumb or table cell. |
| `<cre8-text-passage>` | `Cre8TextPassage` | yes | The text-passage component acts a general wrapper element for any text content that needs to be used in your project. |

## Actions

> **Intent:** I need the user to do something

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-button>` | `Cre8Button` | yes | The size and state of buttons on the screen serve as visual cues for the user about what they can do and what they should do next. |
| `<cre8-button-group>` | `Cre8ButtonGroup` | yes | Lays out a set of related actions side by side with consistent spacing. |
| `<cre8-danger-button>` | `Cre8DangerButton` | yes | The size and state of buttons on the screen serve as visual cues for the user about what they can do and what they should do next. |
| `<cre8-split-button>` | `Cre8SplitButton` | yes | A secondary button joined to a caret toggle: the main button (labelled by `buttonText`) runs the default action, and the caret reveals related actions. |

## Forms

> **Intent:** I need to collect input from the user

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-checkbox-field>` | `Cre8CheckboxField` | yes | Checkbox Field is the parent container for `checkbox-field-item`. |
| `<cre8-checkbox-field-item>` | `Cre8CheckboxFieldItem` | yes | Checkbox Field Item is the combination of a checkbox input, label and field note. |
| `<cre8-date-picker>` | `Cre8DatePicker` | yes | The Date Picker component renders a form group with label, control, help text and validation styling much like the Field component but exclusively for type=date. |
| `<cre8-field>` | `Cre8Field` | yes | The Field component renders a form group with label, control, help text and validation styling. |
| `<cre8-field-note>` | `Cre8FieldNote` | yes | Field Note gives direction on how to fill out a form field and to alert users of form errors and successes. |
| `<cre8-form>` | `Cre8Form` | yes | The form component groups form-associated Cre8 controls, aggregates their validation on submit, and orchestrates submit and reset. |
| `<cre8-multi-select>` | `Cre8MultiSelect` | yes | Multiselect is used when multiple options can be chosen from a static dropdown This component has a list of items in the dropdown that can be added as "selected tags" The checkbox will always refle... |
| `<cre8-radio-field>` | `Cre8RadioField` | yes | Radio Field is the parent container for `radio-field-item`. |
| `<cre8-radio-field-item>` | `Cre8RadioFieldItem` | yes | A Radio Field Item adds a radio button to a Radio Field. |
| `<cre8-select>` | `Cre8Select` | yes | The Select control is designed and built to be used for selecting between choices in a form. |
| `<cre8-select-tile>` | `Cre8SelectTile` | yes | The Select Tile component is a short block of content inside a visual container that can be used in place of checkboxes, radio buttons, and links. |
| `<cre8-select-tile-list>` | `Cre8SelectTileList` | yes | Select Tile List is a container design to hold multiple Select Tile Components. |

## Data

> **Intent:** I need to show a set of records

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-chart>` | `Cre8Chart` | yes | A flexible chart component built on Chart.js that supports multiple chart types including line, bar, pie, doughnut, radar, polar area, bubble, and scatter charts. |
| `<cre8-list>` | `Cre8List` | yes | A styled list (`<ul>`) for groups of related text or inline content. |
| `<cre8-list-item>` | `Cre8ListItem` | yes | One item in a `cre8-list`; it takes the `listitem` role itself, so it must be a direct child of `cre8-list`. |
| `<cre8-remove-tag>` | `Cre8RemoveTag` | yes | Clicking a Remove Tag causes it to disappear from the page or field (in the case of Multi-Select). |
| `<cre8-table>` | `Cre8Table` | yes | A data table rendered as a native `<table>`, with an optional `caption`, striped or hoverable rows, and a `responsive` behavior that stacks each cell under its column header on small screens. |
| `<cre8-table-body>` | `Cre8TableBody` | yes | The body row group (`<tbody>`) of a `cre8-table`. |
| `<cre8-table-cell>` | `Cre8TableCell` | yes | A data cell (`<td>`) in a `cre8-table-row`. |
| `<cre8-table-header>` | `Cre8TableHeader` | yes | The header row group (`<thead>`) of a `cre8-table`. |
| `<cre8-table-header-cell>` | `Cre8TableHeaderCell` | yes | A column heading cell (`<th>` with the `columnheader` role) in the header row of a `cre8-table`. |
| `<cre8-table-object>` | `Cre8TableObject` | yes | A frame around a `cre8-table` that adds a toolbar above it and a footer below it. |
| `<cre8-table-row>` | `Cre8TableRow` | yes | A row (`<tr>`) in a `cre8-table-header` or `cre8-table-body`. |
| `<cre8-tag>` | `Cre8Tag` | yes | The tag component allows you to make selections, filter content, or trigger actions. |
| `<cre8-tag-list>` | `Cre8TagList` | yes | Tag List must have children which are Tag components that are of type `checkbox` or `radio`. |

## Navigation

> **Intent:** I need the user to move somewhere else

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-breadcrumbs>` | `Cre8Breadcrumbs` | yes | The breadcrumbs component is a secondary navigation pattern that helps a user understand where the user is located. |
| `<cre8-breadcrumbs-item>` | `Cre8BreadcrumbsItem` | yes | One step in a `cre8-breadcrumbs` trail; it takes the `listitem` role and draws the separator caret after its content. |
| `<cre8-footer>` | `Cre8Footer` | yes | The page footer, rendered as a `<footer>` with the `contentinfo` role; use one per page, at the bottom. |
| `<cre8-global-nav>` | `Cre8GlobalNav` | yes | A global navigation bar, rendered as a `<nav>` landmark (labelled by `navAriaLabel`, default "global") around a list of links. |
| `<cre8-global-nav-item>` | `Cre8GlobalNavItem` | yes | One link in a `cre8-global-nav`. |
| `<cre8-header>` | `Cre8Header` | yes | The page header (`<header>`); use one per page, at the top. |
| `<cre8-link>` | `Cre8Link` | yes | Link Component are strictly used in the case where the component will take the user away from the current page to a new url. |
| `<cre8-link-list>` | `Cre8LinkList` | yes | A list of navigation links, such as related links, a footer column or a sidebar menu. |
| `<cre8-link-list-item>` | `Cre8LinkListItem` | yes | One link in a `cre8-link-list`, rendered as a list item containing an anchor to `href`. |
| `<cre8-nav-container>` | `Cre8NavContainer` | yes | Holds the header navigation that collapses into the small-screen menu: below the large breakpoint it is a full-width panel under the header, and from that breakpoint up it lays its children out in ... |
| `<cre8-pagination>` | `Cre8Pagination` | yes | The Pagination component is used to split up a large amount of results by showing only a certain amount on each page. |
| `<cre8-primary-nav>` | `Cre8PrimaryNav` | yes | The site's main navigation, rendered as a `<nav>` landmark (labelled by `navAriaLabel`, default "main") around a list of links. |
| `<cre8-primary-nav-item>` | `Cre8PrimaryNavItem` | yes | One entry in a `cre8-primary-nav`. |
| `<cre8-tab>` | `Cre8Tab` | yes | One tab button in a `cre8-tabs` set; place it in the tabs' default slot, paired by order with a `cre8-tab-panel` in the `panel` slot. |
| `<cre8-tab-panel>` | `Cre8TabPanel` | yes | The content panel for one tab in a `cre8-tabs` set; place it in the tabs' `panel` slot, in the same order as its `cre8-tab`. |
| `<cre8-tabs>` | `Cre8Tabs` | yes | Tabs are used to quickly navigate back and forth between views. |
| `<cre8-tertiary-nav>` | `Cre8TertiaryNav` | yes | A local navigation list for moving between sibling pages or sections, rendered as a `<nav>` landmark (labelled by `navAriaLabel`, default "tertiary"). |
| `<cre8-tertiary-nav-item>` | `Cre8TertiaryNavItem` | yes | One link in a `cre8-tertiary-nav`, pointing at `href`. |
| `<cre8-utility-nav>` | `Cre8UtilityNav` | yes | A compact navigation list for secondary utility links such as sign in or help, rendered as a `<nav>` landmark (labelled by `navAriaLabel`, default "utility"). |
| `<cre8-utility-nav-item>` | `Cre8UtilityNavItem` | yes | One link or action in a `cre8-utility-nav`: an anchor when `href` is set, otherwise a button. |

## Disclosure

> **Intent:** I need to hide content until it is asked for

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-accordion>` | `Cre8Accordion` | yes | The component is a vertically stacked list of headers that reveal or hide sections of related content on a page. |
| `<cre8-accordion-item>` | `Cre8AccordionItem` | yes | The accordion item component delivers large amounts of content in a small space through progressive disclosure. |
| `<cre8-dropdown>` | `Cre8Dropdown` | yes | The Dropdown menu itself is a container that can host multiple interactive items, commonly formatted as a list |
| `<cre8-dropdown-item>` | `Cre8DropdownItem` | yes | The Dropdown item component is designed to be used with Dropdown component, each item represents a selectable option or action within the dropdown menu. |
| `<cre8-modal>` | `Cre8Modal` | yes | Modal component should be used in all modal situations. |
| `<cre8-popover>` | `Cre8Popover` | yes | The Popover is for progressive disclosure of relevant content often hidden behind a help or info icon. |
| `<cre8-submenu>` | `Cre8Submenu` | yes | A vertical list of secondary navigation links or actions, typically shown in a `cre8-primary- nav-item` mega-menu panel or a `cre8-nav-container`. |
| `<cre8-submenu-item>` | `Cre8SubmenuItem` | yes | One entry in a `cre8-submenu`: rendered as a link when `href` is set, otherwise as a button. |
| `<cre8-tooltip>` | `Cre8Tooltip` | yes | The purpose of tooltips is to provide a tip or hint about what a tool, icon, link, or other interaction does. |

## Feedback

> **Intent:** I need to tell the user what just happened or is happening

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-alert>` | `Cre8Alert` | yes | The general purpose of an alert or notification is to draw the user’s attention and provide the user with timely, relevant information. |
| `<cre8-badge>` | `Cre8Badge` | yes | Status badges are used most often in tables or fat rows in a list. |
| `<cre8-inline-alert>` | `Cre8InlineAlert` | yes | In cases when it is necessary to alert the user but a less strong message that cannot be dismissed is desired, use an in-line contextual alert message as the least "severe" message type. |
| `<cre8-loading-spinner>` | `Cre8LoadingSpinner` | yes | A loading spinner notifies the user that their request is being processed while the front end is retrieving data or performing slow computations. |
| `<cre8-percent-bar>` | `Cre8PercentBar` | yes | The percent bar visually indicates a user's current progress and has a few features: a basic display bar with a percentage, an actionable icon that allows a user to revisit a prior step and an acti... |
| `<cre8-progress-meter>` | `Cre8ProgressMeter` | yes | A progress meter provides feedback that the system is working and gives the user an indication of how much time they will wait. |
| `<cre8-progress-steps>` | `Cre8ProgressSteps` | yes | The Progress Steps component is used to display where a user is in a multistep process. |
| `<cre8-progress-steps-item>` | `Cre8ProgressStepsItem` | yes | The Progress Steps Item component is used to display a single step in a multi-step process. |
| `<cre8-skeleton-loader>` | `Cre8SkeletonLoader` | yes | Skeleton Loader allows for the ability to create placeholder UI loading states. |

## Media

> **Intent:** I need to show an image, icon, or mark

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-icon>` | `Cre8Icon` | yes | <svg> is a web component, which can be used with any frontend framework and use any svg. |
| `<cre8-logo>` | `Cre8Logo` | yes | The brand logo, rendered as a link to `href` (typically the home page); place it in `cre8-header`, `cre8-footer` or `cre8-nav-container`. |

## Marketing

> **Intent:** I need to persuade rather than inform

| Tag | React | A2UI | What it is for |
|---|---|---|---|
| `<cre8-feature>` | `Cre8Feature` | yes | A marketing block that pairs body content with an optional image: a heading, text and calls to action next to an image set with `imgSrc` and `imgAlt` (the image renders only when `imgAlt` is set). |
| `<cre8-page-header>` | `Cre8PageHeader` | yes | The title block at the top of a page: renders `heading` as the page's `<h1>`, with a description area below it. |

## Counts

| Surface | Components |
|---|---|
| Web components (`@tmorrow/cre8-wc` v3.0.1) | 88 |
| React wrappers (`@tmorrow/cre8-react` v3.0.1) | 88 |
| A2UI catalog entries (`https://cre8.dev/a2ui/catalogs/cre8-wc/3.0.1`) | 88 |

If these three numbers disagree, the wrappers or the catalog are stale relative to
the components — regenerate them before trusting a count you find elsewhere.
See [Provenance and drift](../07-research.md#provenance-and-drift) for why marketing copy quotes a different number.
