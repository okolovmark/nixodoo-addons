import { registry } from "@web/core/registry";

registry.category("web_tour.tours").add("release_notes_web_responsive_tour", {
    url: "/odoo/action-release_notes.release_note_action",
    steps: () => [
        {
            content: "The icon of web_responsive's apps menu counts the new note",
            trigger: ".o_grid_apps_menu__button .o_release_notes_counter:contains(1)",
        },
        {
            content: "The release notes list is in: its action, which closes web_responsive's menu, has mounted",
            trigger: ".o_action_manager .o_view_controller",
        },
        {
            content: "Open web_responsive's apps menu",
            trigger: ".o_grid_apps_menu__button",
            run: "click",
        },
        {
            content: "The menu announces the note above its search",
            trigger: ".app-menu-container .o_release_notes_announcement:contains(Responsive tour note)",
        },
        {
            content: "Skip it",
            trigger: ".o_release_notes_announcement .o_release_notes_skip",
            run: "click",
        },
        {
            content: "The announcement is gone",
            trigger: "body:not(:has(.o_release_notes_announcement))",
        },
        {
            content: "The counter is gone",
            trigger: ".o_grid_apps_menu__button:not(:has(.o_release_notes_counter))",
        },
    ],
});

registry.category("web_tour.tours").add("release_notes_web_responsive_phone_tour", {
    url: "/odoo/action-release_notes.release_note_action",
    steps: () => [
        {
            content: "The icon of web_responsive's apps menu counts the new note",
            trigger: ".o_grid_apps_menu__button .o_release_notes_counter:contains(1)",
        },
        {
            content: "It is the only counter in the navbar",
            trigger: ".o_main_navbar",
            run() {
                const counters = document.querySelectorAll(".o_main_navbar .o_release_notes_counter");
                if (counters.length !== 1) {
                    throw new Error(`${counters.length} release notes counters in the navbar`);
                }
            },
        },
        {
            content: "The release notes list is in: its action, which closes web_responsive's menu, has mounted",
            trigger: ".o_action_manager .o_view_controller",
        },
        {
            content: "Open web_responsive's apps menu",
            trigger: ".o_grid_apps_menu__button",
            run: "click",
        },
        {
            content: "The menu announces the note",
            trigger: ".app-menu-container .o_release_notes_announcement:contains(Responsive tour note)",
        },
    ],
});
