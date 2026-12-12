import {registry} from "@web/core/registry";

registry.category("web_tour.tours").add("release_notes_announcement_tour", {
    url: "/web#action=release_notes.release_note_action",
    steps: () => [
        {
            content: "Release Notes is open: opening the main menu earlier would race the action",
            trigger: ".o_list_view",
        },
        {
            content: "The main menu icon counts the new notes",
            trigger: ".o_navbar_apps_menu .o_release_notes_counter:contains(2)",
        },
        {
            // not stepUtils.showAppsMenuItem: web_responsive's tests patch it to a click that opens nothing;
            // web_responsive puts a button of its own in place of Odoo's dropdown on 18.0
            content: "Open the main menu",
            trigger: ".o_navbar_apps_menu :is(.dropdown-toggle, .o_grid_apps_menu__button)",
            run: "click",
        },
        {
            content: "The main menu announces both notes and names the newest",
            trigger: ".o_release_notes_announcement:contains(2 new updates):contains(Tour note newest)",
        },
        {
            content: "View opens the newest note",
            trigger: ".o_release_notes_announcement .o_release_notes_view",
            run: "click",
        },
        {
            content: "The newest note is open, the pager counts both",
            trigger: ".o_pager_counter:contains(1 / 2)",
        },
        {
            content: "The newest note is open, the pager counts both",
            trigger: ".o_form_view .oe_title:contains(Tour note newest)",
        },
        {
            content: "Go to the other new note",
            trigger: ".o_pager_next",
            run: "click",
        },
        {
            content: "The older note is open; both are seen",
            trigger: ".o_navbar_apps_menu:not(:has(.o_release_notes_counter))",
        },
        {
            content: "The older note is open; both are seen",
            trigger: ".o_form_view .oe_title:contains(Tour note older)",
        },
    ],
});
