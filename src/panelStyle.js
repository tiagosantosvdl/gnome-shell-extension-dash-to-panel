// Modified by Tiago Santos since 2026-10-10 (see NOTICE).
/*
 * This file is part of the Dash-To-Panel extension for Gnome 3
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 * Credits:
 * Ideas for recursing child actors and assigning inline styles
 * are based on code from the StatusAreaHorizontalSpacing extension
 * https://bitbucket.org/mathematicalcoffee/status-area-horizontal-spacing-gnome-shell-extension
 * mathematical.coffee@gmail.com
 */

import St from 'gi://St'

import * as Utils from './utils.js'
import { SETTINGS } from './extension.js'

// Actors carrying this class, and their descendants, space themselves from the
// same setting; never style them.
export const SPACING_MANAGED_CLASS = 'dtp-spacing-managed'

function isLeaf(actor) {
  return actor instanceof St.Icon || actor instanceof St.Label
}

function isPaired(icon, label) {
  return (
    icon instanceof St.Icon &&
    label instanceof St.Label &&
    icon.visible &&
    label.visible &&
    !label.has_style_class_name(SPACING_MANAGED_CLASS) &&
    !icon.has_style_class_name(SPACING_MANAGED_CLASS)
  )
}

// Padding before and after an item: the item padding, except between an icon
// and the readout right after it in the same box, which are half as far apart
// as separate items.
function itemPaddings(actor, padding) {
  let half = Math.floor(padding / 2)
  let start = padding
  let end = padding

  if (isPaired(actor, actor.get_next_sibling())) end = half
  if (isPaired(actor.get_previous_sibling(), actor)) start = padding - half

  return [start, end]
}

export const PanelStyle = class {
  enable(panel) {
    this.panel = panel
    this._watched = new Map()
    this._watchedItems = new Set()
    // owner of the notify::style connections, kept apart from the others so
    // that restoring one actor's style does not drop its other connections
    this._styleOwner = {}

    this._applyStyles()

    this._bindSettingsChanges()
  }

  disable() {
    for (let i = 0; i < this._dtpSettingsSignalIds.length; ++i) {
      SETTINGS.disconnect(this._dtpSettingsSignalIds[i])
    }

    this._removeStyles()
  }

  _bindSettingsChanges() {
    let configKeys = [
      'tray-size',
      'leftbox-size',
      'tray-padding',
      'leftbox-padding',
      'status-icon-padding',
    ]

    this._dtpSettingsSignalIds = []

    for (let i in configKeys) {
      this._dtpSettingsSignalIds.push(
        SETTINGS.connect(
          'changed::' + configKeys[i],
          Utils.skipUnchanged(SETTINGS, configKeys[i], () => {
            this._removeStyles()
            this._applyStyles()
          }),
        ),
      )
    }
  }

  _applyStyles() {
    this._rightBoxOperations = []
    this._workspaceSelectorOperations = []

    let isVertical = this.panel.geom.vertical
    let paddingStyle = 'padding: ' + (isVertical ? '%dpx 0' : '0 %dpx')

    // A status icon padding of zero or more is the shared item spacing: every
    // icon and label gets that padding on each side (gap = 2 x padding), an
    // icon and its readout are half as far apart, and panel buttons get no
    // padding, so all gaps between items are equal and tray padding is unused.
    let itemPadding = SETTINGS.get_int('status-icon-padding')
    let itemSpacing = itemPadding >= 0
    let trayPadding = itemSpacing ? 0 : SETTINGS.get_int('tray-padding')

    // With item spacing the paddings must win over inline styles set by the
    // indicators themselves (AppIndicator icons set 'padding: 0'), so they
    // go after the original inline style.
    let trayOperation = (padding, late = false) => {
      let operation = {}
      let trayPaddingStyleLine

      if (isVertical) {
        trayPaddingStyleLine = paddingStyle.format(padding)
        operation.compareFn = function (actor) {
          let parent = actor.get_parent()
          return (
            parent &&
            parent.has_style_class_name &&
            parent.has_style_class_name('panel-button')
          )
        }
      } else {
        trayPaddingStyleLine = '-natural-hpadding: %dpx'.format(padding)
        trayPaddingStyleLine += '; -minimum-hpadding: %dpx'.format(padding)

        operation.compareFn = function (actor) {
          return (
            actor.has_style_class_name &&
            actor.has_style_class_name('panel-button')
          )
        }
      }

      operation.applyFn = (actor, operationIdx) => {
        this._overrideStyle(actor, trayPaddingStyleLine, operationIdx, late)
        this._refreshPanelButton(actor)
      }

      return operation
    }

    if (trayPadding >= 0)
      this._rightBoxOperations.push(trayOperation(trayPadding, itemSpacing))

    this._itemPadding = itemPadding
    this._isVertical = isVertical

    if (itemSpacing) {
      this._rightBoxOperations.push({
        compareFn: (actor) => isLeaf(actor),
        applyFn: (actor, operationIdx) =>
          this._applyItemStyle(actor, operationIdx),
      })
      this._rightBoxOperations.push({
        compareFn: (actor) => actor instanceof St.BoxLayout,
        applyFn: (actor, operationIdx) =>
          this._overrideStyle(actor, 'spacing: 0', operationIdx, true),
      })

      // The workspace indicator keeps its own inner spacing; only its button
      // gets half the gap, like every item edge.
      this._workspaceSelectorOperations.push(trayOperation(itemPadding, true))
    }

    let trayContentSize = SETTINGS.get_int('tray-size')
    if (trayContentSize > 0) {
      let trayIconSizeStyleLine = 'icon-size: %dpx'.format(trayContentSize)
      let trayContentSizeStyleLine = 'font-size: %dpx'.format(trayContentSize)
      let sizeOperations = [
        {
          compareFn: (actor) =>
            actor.constructor && actor.constructor.name == 'St_Icon',
          styleLine: trayIconSizeStyleLine,
        },
        {
          compareFn: (actor) =>
            actor.constructor && actor.constructor.name == 'St_Label',
          styleLine: trayContentSizeStyleLine,
        },
      ]

      for (let operations of [
        this._rightBoxOperations,
        this._workspaceSelectorOperations,
      ]) {
        for (let sizeOperation of sizeOperations) {
          let idx = operations.length
          operations.push({
            compareFn: sizeOperation.compareFn,
            applyFn: (actor) =>
              this._overrideStyle(actor, sizeOperation.styleLine, idx),
          })
        }
      }

      this._overrideStyle(this.panel._rightBox, trayContentSizeStyleLine, 0)
      this._overrideStyle(this.panel._centerBox, trayContentSizeStyleLine, 0)
      this._overrideStyle(
        this.panel._workspaceSelectorBox,
        trayContentSizeStyleLine,
        0,
      )
    }

    if (!itemSpacing)
      this._workspaceSelectorOperations = this._rightBoxOperations

    // center box has been moved next to the right box and will be treated the same
    this._centerBoxOperations = this._rightBoxOperations

    this._leftBoxOperations = []

    let leftboxPadding = SETTINGS.get_int('leftbox-padding')
    if (leftboxPadding >= 0) {
      let leftboxPaddingStyleLine = paddingStyle.format(leftboxPadding)
      let operation = {}
      operation.compareFn = function (actor) {
        let parent = actor.get_parent()
        return (
          parent &&
          parent.has_style_class_name &&
          parent.has_style_class_name('panel-button')
        )
      }
      operation.applyFn = (actor, operationIdx) => {
        this._overrideStyle(actor, leftboxPaddingStyleLine, operationIdx)
      }
      this._leftBoxOperations.push(operation)
    }

    let leftboxContentSize = SETTINGS.get_int('leftbox-size')
    if (leftboxContentSize > 0) {
      let leftboxIconSizeStyleLine = 'icon-size: %dpx'.format(
        leftboxContentSize,
      )
      let operation = {}
      operation.compareFn = function (actor) {
        return actor.constructor && actor.constructor.name == 'St_Icon'
      }
      operation.applyFn = (actor, operationIdx) => {
        this._overrideStyle(actor, leftboxIconSizeStyleLine, operationIdx)
      }
      this._leftBoxOperations.push(operation)

      let leftboxContentSizeStyleLine = 'font-size: %dpx'.format(
        leftboxContentSize,
      )
      operation = {}
      operation.compareFn = function (actor) {
        return actor.constructor && actor.constructor.name == 'St_Label'
      }
      operation.applyFn = (actor, operationIdx) => {
        this._overrideStyle(actor, leftboxContentSizeStyleLine, operationIdx)
      }
      this._leftBoxOperations.push(operation)

      this._overrideStyle(this.panel._leftBox, leftboxContentSizeStyleLine, 0)
    }

    this._applyStylesRecursively()
  }

  _removeStyles() {
    for (let actor of this._watched.keys()) actor.disconnectObject(this)
    this._watched.clear()
    for (let actor of this._watchedItems) actor.disconnectObject(this)
    this._watchedItems.clear()

    this._restoreOriginalStyle(this.panel._rightBox)
    this._restoreOriginalStyle(this.panel._centerBox)
    this._restoreOriginalStyle(this.panel._leftBox)
    this._restoreOriginalStyle(this.panel._workspaceSelectorBox)

    for (let [root] of this._getStyleRoots()) this._recursiveRestore(root)
  }

  // Each root is styled with its operations, and watched so that items added
  // later at any depth (extension indicators, rebuilt clock content) are too.
  _getStyleRoots() {
    return [
      // the system menu is moved from the right box to the panel
      [this.panel._rightBox, this._rightBoxOperations],
      [
        this.panel.statusArea[Utils.getSystemMenuInfo().name]?.container,
        this._rightBoxOperations,
      ],
      [this.panel._workspaceSelectorBox, this._workspaceSelectorOperations],
      // the date menu is moved from the center box to the panel
      [this.panel._centerBox, this._centerBoxOperations],
      [this.panel.statusArea.dateMenu?.container, this._centerBoxOperations],
      [this.panel._leftBox, this._leftBoxOperations],
    ].filter(([root]) => root)
  }

  _applyStylesRecursively() {
    for (let [root, operations] of this._getStyleRoots()) {
      if (!operations.length) continue

      this._watch(root, operations)
      for (let child of root.get_children())
        this._recursiveApply(child, operations)
    }
  }

  _watch(actor, operations) {
    // an actor moved to another root (the workspace indicator is moved out of
    // the right box) follows the operations of its new root
    let watched = this._watched.has(actor)

    this._watched.set(actor, operations)
    if (watched) return

    actor.connectObject(
      'child-added',
      (container, child) => {
        if (this._refreshingPanelButton) return

        // drop styles from a previous root before applying this one's
        this._restoreOriginalStyle(child, false)
        this._recursiveRestore(child, false)
        this._recursiveApply(child, this._watched.get(actor))
        this._restyleItems(actor)
      },
      'child-removed',
      () => {
        if (!this._refreshingPanelButton) this._restyleItems(actor)
      },
      'destroy',
      () => this._watched.delete(actor),
      this,
    )
  }

  _recursiveApply(actor, operations) {
    if (
      actor.has_style_class_name &&
      actor.has_style_class_name(SPACING_MANAGED_CLASS)
    )
      return

    for (let i in operations) {
      let o = operations[i]
      if (o.compareFn(actor)) o.applyFn(actor, i)
    }

    if (isLeaf(actor)) return

    this._watch(actor, operations)

    for (let child of actor.get_children())
      this._recursiveApply(child, operations)
  }

  _applyItemStyle(actor, operationIdx) {
    let [start, end] = itemPaddings(actor, this._itemPadding)
    let margin = this._isVertical
      ? `margin: ${start}px 0 ${end}px 0`
      : `margin: 0 ${end}px 0 ${start}px`

    actor._dtp_item_operation = operationIdx
    this._overrideStyle(actor, margin + '; padding: 0', operationIdx, true)

    // an icon and its readout pair only while both are shown
    if (!this._watchedItems.has(actor)) {
      this._watchedItems.add(actor)
      actor.connectObject(
        'notify::visible',
        () => this._restyleItems(actor.get_parent()),
        'destroy',
        () => this._watchedItems.delete(actor),
        this,
      )
    }
  }

  _restyleItems(container) {
    for (let child of container?.get_children() ?? []) {
      if (
        child._dtp_item_operation !== undefined &&
        child._dtp_style_overrides !== undefined
      )
        this._applyItemStyle(child, child._dtp_item_operation)
    }
  }

  _recursiveRestore(actor, refresh = true) {
    for (let child of actor.get_children()) {
      this._restoreOriginalStyle(child, refresh)
      this._recursiveRestore(child, refresh)
    }
  }

  _overrideStyle(actor, styleLine, operationIdx, late = false) {
    if (actor._dtp_original_inline_style === undefined) {
      actor._dtp_original_inline_style = actor.get_style()
    }

    if (actor._dtp_style_overrides === undefined) {
      actor._dtp_style_overrides = {}
      actor._dtp_late_overrides = {}
    }

    actor._dtp_style_overrides[operationIdx] = styleLine
    actor._dtp_late_overrides[operationIdx] = late
    this._composeStyle(actor)

    // indicators may replace their inline style later (AppIndicator does on
    // theme and icon size changes); keep our overrides on top of the new one
    if (!actor._dtp_style_watched) {
      actor._dtp_style_watched = true
      actor.connectObject(
        'notify::style',
        () => this._onStyleChanged(actor),
        this._styleOwner,
      )
    }
  }

  // Overrides applied before the original inline style, the original, then
  // the overrides that must win over it.
  _composeStyle(actor) {
    let early = []
    let late = []
    for (let i in actor._dtp_style_overrides)
      (actor._dtp_late_overrides[i] ? late : early).push(
        actor._dtp_style_overrides[i],
      )

    let parts = [...early, actor._dtp_original_inline_style || '', ...late]
      .map((part) => part.trim().replace(/;+$/, '').trim())
      .filter(Boolean)

    actor._dtp_applied_style = parts.join('; ') + ';'
    actor.set_style(actor._dtp_applied_style)
  }

  _onStyleChanged(actor) {
    if (
      actor._dtp_original_inline_style === undefined ||
      actor.get_style() === actor._dtp_applied_style
    )
      return

    actor._dtp_original_inline_style = actor.get_style()
    this._composeStyle(actor)

    if (actor.has_style_class_name('panel-button'))
      this._refreshPanelButton(actor)
  }

  _restoreOriginalStyle(actor, refresh = true) {
    if (actor._dtp_original_inline_style === undefined) return

    actor.disconnectObject(this._styleOwner)
    actor.set_style(actor._dtp_original_inline_style)
    delete actor._dtp_original_inline_style
    delete actor._dtp_style_overrides
    delete actor._dtp_late_overrides
    delete actor._dtp_applied_style
    delete actor._dtp_style_watched
    delete actor._dtp_item_operation

    if (refresh && actor.has_style_class_name('panel-button')) {
      this._refreshPanelButton(actor)
    }
  }

  _refreshPanelButton(actor) {
    let parent = actor.get_parent()

    if (actor.visible && parent) {
      //force gnome 3.34+ to refresh (having problem with the -natural-hpadding)
      let children = parent.get_children()
      let actorIndex = 0

      if (children.length > 1) {
        actorIndex = children.indexOf(actor)
      }

      // re-adding the button must not be handled as a new item
      this._refreshingPanelButton = true
      try {
        parent.remove_child(actor)
        parent.insert_child_at_index(actor, actorIndex)
      } finally {
        this._refreshingPanelButton = false
      }
    }
  }
}
