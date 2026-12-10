import { html,  } from 'lit';
import { property, state } from 'lit/decorators.js';
import { Cre8Element } from '../cre8-element';
import '../button/button';
import styles from './split-button.styles.js';

/**
 * A secondary button joined to a caret toggle: the main button (labelled by `buttonText`) runs the
 * default action, and the caret reveals related actions. Use it when one action is the default and
 * a few alternatives belong with it; use `cre8-button` for a single action, or `cre8-dropdown` for
 * a menu with no default. Put one `cre8-dropdown` in as its child; it is rendered only while the
 * caret toggle is open.
 *
 * @slot - The component content , this will consist of the dropdown when the user clicks the caret
 *
 * @fires split-button-text-click - Fires when the main text button is clicked.
 * @fires split-button-dropdown-click - Fires when the dropdown toggle is clicked.
 */
export class Cre8SplitButton extends Cre8Element {
    static styles = [styles];

  @state()
      private dropdownOpen = false;

  /**
   * Disables both the main button and the dropdown toggle.
   */
  @property({ type: Boolean, reflect: true })
      disabled?: boolean;

  /**
   * Size variant
   * <cre8-text-passage size="sm">
   * <ul>
   * <li>**sm** shrinks the button typography and overall size</li>
   * <li>**lg** increases the button typography size and overall size</li>
   * </ul>
   * </cre8-text-passage>
   */
  @property()
      size?: 'sm' | 'lg';

  /**
   * Display text on the button
   */
  @property()
      buttonText: string;

  render() {
      const componentClassNames = this.componentClassNames('cre8-c-split-button', {});

      return html`
      <div class="${componentClassNames}">
        <div class="cre8-c-split-button__button-container">
          <cre8-button
            class="cre8-c-split-button__text-button"
            variant="secondary"
            splitButtonType="text"
            ?disabled=${this.disabled}
            text="${this.buttonText}"
            size="${this.size}"
            @click="${this._textClick}"
          >
          </cre8-button>
          <cre8-button
            class="cre8-c-split-button__arrow-button"
            variant="icon-only secondary"
            splitButtonType="caret"
            iconName="${this.dropdownOpen ? 'delta-down' : 'delta-up'}"
            ?disabled=${this.disabled}
            hideText="true"
            size="${this.size}"
            @click="${this._dropdownClick}"
          >
          </cre8-button>
        </div>
        ${this.dropdownOpen ? html`<slot></slot>` : ''}
      </div>
    `;
  }

  private _textClick(e: MouseEvent) {
      this.dispatchWithLegacyAlias(new Event('split-button-text-click', e));
  }

  private _dropdownClick(e: MouseEvent) {
      this.dropdownOpen = !this.dropdownOpen;
      this.dispatchWithLegacyAlias(new Event('split-button-dropdown-click', e));
  }
}

if (customElements.get('cre8-split-button') === undefined) {
    customElements.define('cre8-split-button', Cre8SplitButton);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-split-button': Cre8SplitButton;
  }
}

export default Cre8SplitButton;
