import { getPageCapabilities } from './pageCapabilities.js'

// `opensView` marks a link whose dialog opens over the menu it was picked from on
// a phone, so closing the dialog comes back to that menu.
export function generatePageLinks(
    activePage,
    {
        miniAppConfigMode,
        tableStatsView,
        tableStatsEditMode,
        tableConfigureMode,
        tablePullPageId = null,
        handlers,
    },
) {
    const links = []

    if (!activePage?.id) {
        return links
    }

    const capabilities = getPageCapabilities(activePage.type)

    if (!capabilities.pageTools) {
        return [
            {
                href: '#page-help',
                text: 'Help',
                onClick: handlers.openHelp,
                opensView: true,
            },
        ]
    }

    links.push({
        href: '#view-page-history',
        text: 'History',
        onClick: handlers.openHistory,
        opensView: true,
    })

    links.push({
        href: '#view-page-uploads',
        text: 'Uploads',
        onClick: handlers.openUploads,
        opensView: true,
    })

    links.push({
        href: '#backlinks',
        text: 'Backlinks',
        onClick: handlers.toggleBacklinks,
    })

    if (capabilities.styles) {
        links.push({
            href: '#view-page-styles',
            text: 'Styles',
            onClick: handlers.openStyles,
            opensView: true,
        })
    }

    if (activePage.type === 'Table' && activePage.view_only === false) {
        // Only once the open table has said it has a pull script.
        if (tablePullPageId === activePage.id) {
            links.push({
                href: '#pull',
                text: 'Pull',
                onClick: handlers.pullTable,
            })
        }
        if (!tableStatsView) {
            if (!tableConfigureMode) {
                links.push({
                    href: '#configure-table',
                    text: 'Configure Table',
                    onClick: handlers.configureTable,
                })
            } else {
                links.push({
                    href: '#exit-configure-table',
                    text: 'Exit Configuration',
                    active: true,
                    onClick: handlers.exitConfigureTable,
                })
            }
        }
        if (!tableConfigureMode) {
            links.push({
                href: '#stats',
                text: 'Stats',
                active: tableStatsView,
                onClick: handlers.toggleTableStats,
            })
            if (tableStatsView) {
                links.push({
                    href: '#edit-stats',
                    text: 'Edit Stats',
                    active: tableStatsEditMode,
                    onClick: handlers.toggleTableStatsEdit,
                })
            }
        }
    }

    if (activePage.type === 'MiniApp' && activePage.view_only === false) {
        if (!miniAppConfigMode) {
            links.push({
                href: '#configure-mini-app',
                text: 'Configure Mini App',
                onClick: handlers.configureMiniApp,
            })
        } else {
            links.push({
                href: '#exit-configure-mini-app',
                text: 'Exit Configuration',
                onClick: handlers.exitConfigureMiniApp,
            })
        }
    }

    if (capabilities.export) {
        links.push({
            href: '#export',
            text: 'Export',
            onClick: handlers.exportPage,
        })
    }

    links.push({
        href: '#page-help',
        text: 'Help',
        onClick: handlers.openHelp,
        opensView: true,
    })

    if (activePage.parent_id !== undefined && activePage.parent_id !== null) {
        links.push({
            type: 'link',
            href: `/page/${activePage.parent_id}`,
            text: 'Open Page Group',
            target: '_blank',
        })
    }

    return links
}
