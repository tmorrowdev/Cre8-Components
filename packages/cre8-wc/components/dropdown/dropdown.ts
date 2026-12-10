import { html, nothing,  } from 'lit';
import { property, query, state } from 'lit/decorators.js';
import svgCaretDown from '@tmorrow/cre8-wc/icons/Caret_Down_Filled.svg?raw';
import { Cre8Element } from '../cre8-element';
import { syncLightChildren, type ChildSpec } from '../utils/light-children';
import styles from './dropdown.styles.js';

/** One item in a data-driven dropdown. */
export interface Cre8DropdownItemData {
  text: string;
  ariaLabel?: string;
}

/**
 * The Dropdown menu itself is a container that can host multiple interactive items, commonly formatted as a list
 *
 * @slot - The `cre8-dropdown-item` children of the menu
 */


export class Cre8Dropdown extends Cre8Element {
    static styles = [styles];

    @state() private open = false;

  /**
   * Dropdown header
   */
  @property({ type: String })
      buttonText = '';

  /**
   * Enables scrolling once content reached to specified height, the height should mention in px units, ex: 100px
   */
  @property()
      maxHeight?: string;

  @query('.cre8-c-dropdown')
      private dropdownContent!: HTMLElement;

  /**
   * button text represents as a link
   */
  @property()
      dropdownWithLink = false;

  constructor() {
      super();
      this._closeDropdown.bind(this);
  }

  connectedCallback() {
      super.connectedCallback();
      document.addEventListener('click', this._closeDropdown);
  }

  disconnectedCallback() {
      super.disconnectedCallback();
      document.removeEventListener('click', this._closeDropdown);
  }

  private _toggleDropdown(e: Event) {
      e.preventDefault();
      e.stopPropagation();
      this.open = !this.open;
      if (this.open) {
          this._updateDropdownPosition();
      }
  }


  private _updateDropdownPosition() {
      if (this.dropdownContent && this.open) {
          if (this.maxHeight) {
              this.dropdownContent.style.maxHeight = this.maxHeight;
              this.dropdownContent.style.overflowY = 'auto';
          }
          if (this.dropdownWithLink) {
              this.dropdownContent.style.top = '85%';
          }
      }
  }

  private _closeDropdown() {
      this.open = false;
  }
  /**
   * Items for a data-driven dropdown. Set this and the dropdown builds its own
   * `cre8-dropdown-item` children in the light DOM.
   */
  @property({ type: Array })
      items?: Cre8DropdownItemData[];

  /** The composition the data property stands for. */
  private buildComposition(): ChildSpec[] | null {
      if (!this.items) return null;
      return this.items.map((item) => ({
          tag: 'cre8-dropdown-item',
          props: item.ariaLabel ? { ariaLabel: item.ariaLabel } : undefined,
          text: item.text,
      }));
  }

  protected updated(changed: Map<string, unknown>): void {
      if (['items'].some((key) => changed.has(key))) {
          syncLightChildren(this, this.buildComposition());
      }
  }


  render() {
      const componentClassNames = this.componentClassNames('cre8-c-dropdown', {
          'cre8-c-dropdown--close': !this.open,
          'cre8-c-dropdown--open': this.open,
      });

      return html`
      <div class="cre8-c-dropdown-container">
      ${this.dropdownWithLink
        ? html`<a href="#" aria-haspopup="true" class="cre8-c-dropdown--toggle cre8-c-dropdown--link" aria-expanded="${this.open ? 'true' : 'false'}" @click="${this._toggleDropdown}">${this.buttonText}
        ${this.buttonText
        ? html`<cre8-icon svg='${svgCaretDown}' aria-hidden="true" class="cre8-c-dropdown--icon-link"></cre8-icon>`
        : nothing}
      </a>`
        : html`<button aria-haspopup="true" class="cre8-c-dropdown--toggle cre8-c-dropdown--button" aria-expanded="${this.open ? 'true' : 'false'}" @click="${this._toggleDropdown}">${this.buttonText}
      ${this.buttonText
        ? html`<cre8-icon svg='${svgCaretDown}' aria-hidden="true" class="cre8-c-dropdown--icon-button"></cre8-icon>`
        : nothing}
        </button>`
}
        <ul role="list" class="${componentClassNames}">
          <slot></slot>
        </ul>
      </div>
    `;
  }
}

if (customElements.get('cre8-dropdown') === undefined) {
    customElements.define('cre8-dropdown', Cre8Dropdown);
}
declare global {
  interface HTMLElementTagNameMap {
    'cre8-dropdown': Cre8Dropdown;
  }
}

export default Cre8Dropdown;
