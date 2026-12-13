/** @odoo-module **/
/**
 * The few test helpers this module's suites use, on Odoo 17's QUnit and test helpers: suites, expectations,
 * DOM queries and actions, RPC answers, services and a mounted component, each test starting afresh.
 */
import { reactive } from "@odoo/owl";
import { registerCleanup } from "@web/../tests/helpers/cleanup";
import { makeTestEnv } from "@web/../tests/helpers/mock_env";
import { makeFakeLocalizationService, makeFakeRPCService, mocks } from "@web/../tests/helpers/mock_services";
import {
    getFixture,
    mount,
    nextTick,
    patchDate,
    patchTimeZone,
    patchWithCleanup,
    triggerEvent,
} from "@web/../tests/helpers/utils";
import { datetimePickerService } from "@web/core/datetime/datetimepicker_service";
import { dialogService } from "@web/core/dialog/dialog_service";
import { WarningDialog } from "@web/core/errors/error_dialogs";
import { errorService } from "@web/core/errors/error_service";
import { hotkeyService } from "@web/core/hotkeys/hotkey_service";
import { localization } from "@web/core/l10n/localization";
import { translatedTerms } from "@web/core/l10n/translation";
import { MainComponentsContainer } from "@web/core/main_components_container";
import { RPCError } from "@web/core/network/rpc_service";
import { notificationService } from "@web/core/notifications/notification_service";
import { ormService } from "@web/core/orm_service";
import { overlayService } from "@web/core/overlay/overlay_service";
import { popoverService } from "@web/core/popover/popover_service";
import { registry } from "@web/core/registry";
import { uiService } from "@web/core/ui/ui_service";
import { userService } from "@web/core/user_service";

export { patchWithCleanup, reactive };

const TIMEOUT = 5000;

/** What a test sets up, emptied before each one. */
const current = {
    assert: null,
    rpcHandlers: [],
    serviceMocks: {},
    steps: [],
    serverErrors: [],
    env: null,
    langParameters: {},
    pointerType: "mouse",
};

QUnit.testStart(() => {
    Object.assign(current, {
        assert: null,
        rpcHandlers: [],
        serviceMocks: {},
        steps: [],
        serverErrors: [],
        env: null,
        pointerType: "mouse",
    });
    current.langParameters = {};
});

let currentHooks = null;

// Suites and tests

export function describe(name, fn) {
    QUnit.module(name, (hooks) => {
        const parentHooks = currentHooks;
        currentHooks = hooks;
        try {
            fn();
        } finally {
            currentHooks = parentHooks;
        }
    });
}
// the desktop and phone suites are bundles of their own
describe.tags = () => {};
describe.current = { tags: () => {} };

export function beforeEach(fn) {
    currentHooks.beforeEach(fn);
}

export function before(fn) {
    currentHooks.before(fn);
}

/** Odoo 17's QUnit translates every term already. */
export function allowTranslations() {}

export function test(name, fn) {
    QUnit.test(name, async (assert) => {
        current.assert = assert;
        await fn();
    });
}

/**
 * The language parameters of the user, as the server sends them: `week_start` and `direction` here. Given in a
 * suite, for each of its tests; in a test, for that test.
 */
export function defineParams({ lang_parameters: { week_start: weekStart, direction } = {} }) {
    const apply = () => {
        const parameters = {};
        if (weekStart !== undefined) {
            parameters.weekStart = weekStart;
        }
        if (direction !== undefined) {
            parameters.direction = direction;
        }
        Object.assign(current.langParameters, parameters);
        patchWithCleanup(localization, parameters);
    };
    if (current.assert) {
        apply();
    } else {
        beforeEach(apply);
    }
}

// Expectations

function normalize(text) {
    return text.replace(/\s+/g, " ").trim();
}

export function getText(element) {
    return normalize(element.innerText ?? element.textContent);
}

function asElement(target) {
    return typeof target === "string" ? queryOne(target) : target;
}

function matches(actual, expected) {
    return expected instanceof RegExp ? expected.test(actual) : actual === expected;
}

function isVisible(element) {
    return Boolean(element.offsetWidth || element.offsetHeight || element.getClientRects().length);
}

function makeMatchers(actual, isNot) {
    const assert = current.assert;
    const wrap = (matcher) =>
        function (expected, message = "") {
            return matcher(expected, typeof message === "object" ? message.message || "" : message);
        };
    const check = (isOk, message) => assert.ok(isNot ? !isOk : isOk, `${isNot ? "not: " : ""}${message}`);
    const matchers = {
        toBe(expected, message = "") {
            if (isNot) {
                assert.notStrictEqual(actual, expected, message);
            } else {
                assert.strictEqual(actual, expected, message);
            }
        },
        toEqual(expected, message = "") {
            if (isNot) {
                assert.notDeepEqual(actual, expected, message);
            } else {
                assert.deepEqual(actual, expected, message);
            }
        },
        toHaveCount(count, message = "") {
            const found = typeof actual === "string" ? queryAll(actual).length : actual.length;
            if (isNot) {
                assert.notStrictEqual(found, count, message || `${actual} count`);
            } else {
                assert.strictEqual(found, count, message || `${actual} count`);
            }
        },
        toHaveLength(length, message = "") {
            assert.strictEqual(actual.length, length, message);
        },
        toHaveText(expected, message = "") {
            const text = getText(asElement(actual));
            check(matches(text, expected), message || `${actual} has the text ${expected}, not "${text}"`);
        },
        toHaveValue(expected, message = "") {
            const value = asElement(actual).value;
            assert.strictEqual(typeof expected === "number" ? Number(value) : value, expected, message || `${actual} value`);
        },
        toHaveClass(classNames, message = "") {
            const element = asElement(actual);
            const names = Array.isArray(classNames) ? classNames : classNames.split(/\s+/);
            check(
                names.every((name) => element.classList.contains(name)),
                message || `${actual} has the class ${names.join(" ")}, not "${element.className}"`
            );
        },
        toHaveAttribute(name, value, message = "") {
            const element = asElement(actual);
            if (value === undefined) {
                check(element.hasAttribute(name), message || `${actual} has ${name}`);
            } else {
                const found = element.getAttribute(name);
                check(matches(found, value), message || `${actual} [${name}] is ${value}, not ${found}`);
            }
        },
        toBeCloseTo(expected, { margin = 0.5, message = "" } = {}) {
            check(Math.abs(actual - expected) <= margin, message || `${actual} is close to ${expected}`);
        },
        toInclude(item, message = "") {
            check(actual.includes(item), message || `${JSON.stringify(actual)} includes ${JSON.stringify(item)}`);
        },
        toMatch(pattern, message = "") {
            const text = typeof actual === "string" ? actual : String(actual);
            check(pattern instanceof RegExp ? pattern.test(text) : text.includes(pattern), message || `${text} matches ${pattern}`);
        },
        toBeGreaterThan(value, message = "") {
            check(actual > value, message || `${actual} > ${value}`);
        },
        toBeLessThan(value, message = "") {
            check(actual < value, message || `${actual} < ${value}`);
        },
        toBeVisible(message = "") {
            const elements = typeof actual === "string" ? queryAll(actual) : [actual];
            check(elements.length > 0 && elements.every(isVisible), message || `${actual} is visible`);
        },
        toBeChecked(message = "") {
            check(asElement(actual).checked, message || `${actual} is checked`);
        },
        toBeEnabled(message = "") {
            check(!asElement(actual).disabled, message || `${actual} is enabled`);
        },
    };
    for (const name of ["toBe", "toEqual", "toHaveCount", "toHaveLength", "toHaveText", "toHaveValue", "toHaveClass", "toInclude", "toMatch", "toBeGreaterThan", "toBeLessThan"]) {
        matchers[name] = wrap(matchers[name]);
    }
    return matchers;
}

export function expect(actual) {
    const matchers = makeMatchers(actual, false);
    matchers.not = makeMatchers(actual, true);
    return matchers;
}

expect.step = (value) => {
    current.steps.push(value);
};

expect.verifySteps = (expected, message = "steps") => {
    current.assert.deepEqual(current.steps, expected, message);
    current.steps = [];
};

expect.errors = () => {
    current.assert.expectErrors();
};

/**
 * The errors since the last check, each matching one of `patterns`, in this order: the uncaught ones, and the
 * server's errors answered, which Odoo 17's error service shows in a dialog of its own and QUnit never sees.
 */
expect.verifyErrors = (patterns) => {
    const errors = [...current.serverErrors, ...QUnit.config.current.unverifiedErrors];
    current.assert.strictEqual(errors.length, patterns.length, `errors: ${errors.join(", ")}`);
    patterns.forEach((pattern, index) => {
        current.assert.ok(matches(errors[index] || "", pattern), `error ${errors[index]} matches ${pattern}`);
    });
    current.serverErrors = [];
    QUnit.config.current.unverifiedErrors = [];
};

// DOM queries: jQuery's selectors, :contains() among them, in the test's fixture

export function queryAll(selector, { root = getFixture() } = {}) {
    if (typeof selector !== "string") {
        return [selector];
    }
    return [...$(root).find(selector)];
}

export function queryOne(selector, options) {
    const elements = queryAll(selector, options);
    if (elements.length !== 1) {
        throw new Error(`${elements.length} elements match ${selector}, not one`);
    }
    return elements[0];
}

export function queryFirst(selector, options) {
    return queryAll(selector, options)[0] || null;
}

export function queryAllTexts(selector, options) {
    return queryAll(selector, options).map(getText);
}

export async function waitFor(selector, { timeout = TIMEOUT } = {}) {
    const start = Date.now();
    for (;;) {
        const element = queryFirst(selector);
        if (element) {
            return element;
        }
        if (Date.now() - start > timeout) {
            throw new Error(`no element matches ${selector} after ${timeout} ms`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

// Time

/** The next frame, once Owl has rendered what the last actions changed. */
export async function animationFrame() {
    await nextTick();
}

/** `ms` of real time: the timers of the code tested, vis-timeline's among them, run as they would. */
export async function advanceTime(ms) {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await nextTick();
}

/**
 * The time is `dateString`, "YYYY-MM-DD HH:mm:ss", in the time zone `offsetHours` hours ahead of UTC (Odoo 17's
 * tests run at +1).
 */
export function mockDate(dateString, offsetHours = 1) {
    mockTimeZone(offsetHours);
    const [date, time = "00:00:00"] = dateString.split(" ");
    const [year, month, day] = date.split("-").map(Number);
    const [hours, minutes, seconds] = time.split(":").map(Number);
    patchDate(year, month - 1, day, hours, minutes, seconds);
}

/** A touch screen's presses: the pointer events of the actions are of a finger, not of a mouse. */
export function mockTouch(isTouch) {
    current.pointerType = isTouch ? "touch" : "mouse";
}

/** The time zone of luxon, by which Odoo reads and shows dates: the browser's own is the runner's. */
export function mockTimeZone(offsetHours) {
    patchTimeZone(offsetHours * 60);
}

// DOM actions

function pointerInit(element, init = {}) {
    const rect = element.getBoundingClientRect();
    const clientX = init.clientX ?? rect.left + rect.width / 2;
    const clientY = init.clientY ?? rect.top + rect.height / 2;
    return {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        pageX: clientX,
        pageY: clientY,
        pointerType: current.pointerType,
        ...init,
    };
}

function dispatch(element, type, init) {
    const EventClass = type.startsWith("pointer")
        ? PointerEvent
        : type.startsWith("mouse") || type === "click"
        ? MouseEvent
        : type.startsWith("key")
        ? KeyboardEvent
        : Event;
    element.dispatchEvent(new EventClass(type, { bubbles: true, cancelable: true, composed: true, ...init }));
}

function positionInit({ position, ...init } = {}) {
    return position ? { ...init, clientX: position.x, clientY: position.y } : init;
}

export async function pointerDown(target, options = {}) {
    const init = positionInit(options);
    const element = asElement(target);
    const eventInit = pointerInit(element, { isPrimary: true, pointerId: 1, ...init });
    dispatch(element, "pointerdown", eventInit);
    dispatch(element, "mousedown", eventInit);
    if (element.focus && element.matches("input, button, select, textarea, a, [tabindex]")) {
        element.focus();
    }
    return element;
}

export async function pointerUp(target, options = {}) {
    const init = positionInit(options);
    const element = asElement(target);
    const eventInit = pointerInit(element, { isPrimary: true, pointerId: 1, ...init });
    dispatch(element, "pointerup", eventInit);
    dispatch(element, "mouseup", eventInit);
    return element;
}

export async function click(target, init = {}) {
    const element = asElement(target);
    // a disabled control takes no press
    if (element.matches(":disabled")) {
        await nextTick();
        return;
    }
    await pointerDown(element, init);
    await pointerUp(element, init);
    dispatch(element, "click", pointerInit(element, init));
    await nextTick();
}

export async function hover(target) {
    const element = asElement(target);
    const init = pointerInit(element);
    for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) {
        dispatch(element, type, init);
    }
    await nextTick();
}

export async function press(key) {
    const element = document.activeElement || document.body;
    dispatch(element, "keydown", { key });
    dispatch(element, "keyup", { key });
    await nextTick();
}

function setValue(element, value, { confirm = true } = {}) {
    element.value = value;
    dispatch(element, "input");
    if (confirm) {
        dispatch(element, "change");
    }
}

/** Type `value` in the element with the focus, in place of its text; `confirm: false` leaves it uncommitted. */
export async function edit(value, options) {
    setValue(document.activeElement, value, options);
    await nextTick();
}

/**
 * A drag from the centre of `target`: `moveTo` to an element or to client coordinates, then `drop`, with mouse or
 * touch pointer events, as a user's.
 */
export async function drag(target, { pointerType = current.pointerType, position } = {}) {
    const element = asElement(target);
    let last = pointerInit(element, { pointerType, isPrimary: true, pointerId: 1, ...positionInit({ position }) });
    dispatch(element, "pointerdown", last);
    if (pointerType === "mouse") {
        dispatch(element, "mousedown", last);
    }
    await nextTick();
    const moveTo = async (to, { position, ...init } = {}) => {
        const coordinates = position
            ? { clientX: position.x, clientY: position.y, pageX: position.x, pageY: position.y }
            : to instanceof Element || typeof to === "string"
            ? pointerInit(asElement(to))
            : { clientX: to.x, clientY: to.y, pageX: to.x, pageY: to.y };
        last = { ...last, ...coordinates, ...init };
        const over = document.elementFromPoint(last.clientX, last.clientY) || element;
        dispatch(over, "pointermove", last);
        if (pointerType === "mouse") {
            dispatch(over, "mousemove", last);
        }
        await nextTick();
        return api;
    };
    const drop = async (to, init = {}) => {
        if (to) {
            await moveTo(to, init);
        }
        const over = document.elementFromPoint(last.clientX, last.clientY) || element;
        dispatch(over, "pointerup", last);
        if (pointerType === "mouse") {
            dispatch(over, "mouseup", last);
        }
        await nextTick();
    };
    const cancel = async () => {
        dispatch(element, "pointercancel", last);
        await nextTick();
    };
    const api = { moveTo, drop, cancel };
    return api;
}

export function manuallyDispatchProgrammaticEvent(target, type, init = {}) {
    dispatch(asElement(target), type, init);
}

/** The element `selector` finds, once there, and actions on it that wait for the screen to render. */
export function contains(selector) {
    return {
        async click() {
            await click(await waitFor(selector));
        },
        async edit(value, options) {
            const element = await waitFor(selector);
            element.focus();
            setValue(element, value, options);
            await nextTick();
        },
        async select(value) {
            setValue(await waitFor(selector), value);
            await nextTick();
        },
        async hover() {
            await hover(await waitFor(selector));
        },
    };
}

export { triggerEvent };

// RPC and services

/**
 * Answer the RPCs of `model` and `method`, either a name or a list of names, with `handler`, given
 * { route, model, method, args, kwargs }; `onRpc(route, handler)` answers a route. A handler that returns
 * undefined leaves the call to the next one.
 */
export function onRpc(...args) {
    const handler = args.pop();
    const [modelOrRoute, method] = args;
    const methods = method && (Array.isArray(method) ? method : [method]);
    current.rpcHandlers.push((call) => {
        if (methods) {
            if (call.model !== modelOrRoute || !methods.includes(call.method)) {
                return undefined;
            }
        } else if (modelOrRoute && call.route !== modelOrRoute) {
            return undefined;
        }
        return handler(call);
    });
}

/** The answer of the handlers of `onRpc` to an RPC, undefined if none answers it. */
export async function answerRpcIfHandled(route, params = {}) {
    const call = { route, model: params.model, method: params.method, args: params.args || [], kwargs: params.kwargs || {} };
    for (const handler of current.rpcHandlers) {
        let result;
        try {
            result = await handler(call);
        } catch (error) {
            if (error instanceof RPCError) {
                current.serverErrors.push(`${error.name}: ${error.data?.message}`);
            }
            throw error;
        }
        if (result !== undefined) {
            return result;
        }
    }
    return undefined;
}

async function answerRpc(route, params = {}) {
    const result = await answerRpcIfHandled(route, params);
    if (result === undefined) {
        throw new Error(`No answer to the RPC ${route} ${JSON.stringify(params)}`);
    }
    return result;
}

/** An error as the server sends one: its exception `type`, as AccessError, and its message. */
export function makeServerError({ type = "UserError", message = "" } = {}) {
    const error = new RPCError(message);
    const exceptionName = `odoo.exceptions.${type}`;
    Object.assign(error, {
        message,
        exceptionName,
        type: "server",
        code: 200,
        data: { name: exceptionName, message, arguments: [message], debug: "" },
    });
    return error;
}

export function mockService(name, implementation) {
    current.serviceMocks[name] = implementation;
}

/** The user's: their id, and their language, which luxon names months and days in. */
export const serverState = {
    userId: 7,
    set lang(lang) {
        patchWithCleanup(luxon.Settings, { defaultLocale: lang.replace("_", "-") });
    },
};

export function getService(name) {
    return current.env.services[name];
}

/** The translations of `terms` by module, as the server sends them. */
export function patchTranslations(termsByModule) {
    patchWithCleanup(translatedTerms, Object.assign({}, ...Object.values(termsByModule)));
}

function addServices() {
    // the tests clear the dialogs Odoo shows the server's errors in: its access errors' is a warning
    registry.category("error_dialogs").add("odoo.exceptions.AccessError", WarningDialog, { force: true });
    const services = registry.category("services");
    const defaults = {
        rpc: makeFakeRPCService(answerRpc),
        orm: ormService,
        notification: notificationService,
        dialog: dialogService,
        popover: popoverService,
        overlay: overlayService,
        hotkey: hotkeyService,
        ui: uiService,
        user: userService,
        error: errorService,
        localization: makeFakeLocalizationService(current.langParameters),
        datetime_picker: datetimePickerService,
        action: mocks.action(),
    };
    for (const [name, service] of Object.entries(defaults)) {
        if (name in current.serviceMocks) {
            const implementation = current.serviceMocks[name];
            services.add(name, { start: () => implementation }, { force: true });
        } else if (!services.contains(name)) {
            services.add(name, service);
        }
    }
}

/** The test's env, its services started, made once. */
export async function getTestEnv() {
    if (!current.env) {
        addServices();
        current.env = await makeTestEnv();
    }
    return current.env;
}

/**
 * Mount `Component` in the test's fixture, with Odoo's main components (dialogs, popovers, notifications),
 * `componentEnv` added to its env.
 */
/** The fixture on screen, as wide as the window or `width`: what a press lands on is what is drawn there. */
function showFixture(width) {
    const fixture = getFixture();
    if (!fixture.dataset.shown) {
        const style = fixture.getAttribute("style");
        fixture.dataset.shown = "1";
        registerCleanup(() => {
            delete fixture.dataset.shown;
            if (style === null) {
                fixture.removeAttribute("style");
            } else {
                fixture.setAttribute("style", style);
            }
        });
    }
    Object.assign(fixture.style, {
        position: "fixed",
        top: "0",
        left: "0",
        width: width ? `${width}px` : "100%",
        height: "100%",
        zIndex: "10000",
        // no scrollbar takes its width from what the screen shows
        overflow: "hidden",
        background: "white",
    });
}

/** The screen `width` pixels wide: the fixture's, which Odoo's components lay themselves out in. */
export async function resize({ width }) {
    showFixture(width);
    window.dispatchEvent(new Event("resize"));
    await nextTick();
}

export async function mountWithCleanup(Component, { props = {}, componentEnv = {} } = {}) {
    const env = await getTestEnv();
    const target = getFixture();
    if (!target.dataset.shown) {
        showFixture();
    }
    await mount(MainComponentsContainer, target, { env });
    const component = await mount(Component, target, {
        env: Object.assign(Object.create(env), componentEnv),
        props,
    });
    await nextTick();
    return component;
}
