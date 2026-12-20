import { html,  } from 'lit';
import { property, query } from 'lit/decorators.js';
import { Cre8Element } from '../cre8-element';
import styles from './tab-panel.styles.js';

/**
 * The content panel for one tab in a `cre8-tabs` set; place it in the tabs' `panel` slot, in the
 * same order as its `cre8-tab`. Put any content in it as children; only the active panel is shown,
 * and `cre8-tabs` manages `isActive` and `index`.
 *
 * @slot - The component content
 */
export class Cre8TabPanel extends Cre8Element {
    static styles = [styles];

  /**
   * This will remove focus on panel element
   */
  @property({ type: Boolean, reflect: true })
      skipFocusOnPanel?: boolean;

  /**
   * Indicates if the panel is active
   * <br/><br/> _*This property is dynamically set_
   */
  @property({ type: Boolean, reflect: true })
      isActive?: boolean;

  /**
   * Used to align the tab panel with the tab
   * <br/><br/> _*This property is dynamically set_
   */
  @property({ type: Number })
      index?: number;

  /**
   * Query the tab panel element
   */
  @query('.cre8-c-tab-panel')
      _Cre8TabPanel: HTMLElement;

  /**
   * First updated
   * 1. If skipFocusOnPanel is not true, then allow tabbing to the panel.
   */
  firstUpdated() {
    /* 1 */
      if (!this.skipFocusOnPanel) {
          this._Cre8TabPanel.setAttribute('tabindex', '0');
      }
  }

  render() {
      const componentClassNames = this.componentClassNames('cre8-c-tab-panel', {
          'cre8-is-active': this.isActive,
      });

      return html`
      <div role="tabpanel" class="${componentClassNames}">
        <slot></slot>
      </div>
    `;
  }
}

if (customElements.get('cre8-tab-panel') === undefined) {
    customElements.define('cre8-tab-panel', Cre8TabPanel);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-tab-panel': Cre8TabPanel;
  }
}

export default Cre8TabPanel;
