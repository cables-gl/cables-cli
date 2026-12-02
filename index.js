#! /usr/bin/env node
import { pathToFileURL } from "node:url";
import process from "node:process";
import fs from "fs";
import commandLineArgs from "command-line-args";
import { CablesExport } from "./src/export.js";
import { CablesImport } from "./src/import.js";
import { CablesUpload } from "./src/upload.js";
import { CablesBuild } from "./src/build.js";
import { CablesModule } from "./src/module.js";
import { UsageError } from "./src/usage_error.js";

/**
 * @typedef CommandDefinition
 *
 * @property {string} name
 * @property {string} description
 * @property {CablesModule} class
 * @property {boolean} [visible]
 */

const runningAsCli = (() =>
{
    if (!process?.argv[1]) return false;
    const thisUrl = new URL(import.meta.url);
    const argv1Real = fs.realpathSync(process.argv[1]); // resolve .bin/cables -> .../index.js
    const argv1Url = pathToFileURL(argv1Real);
    return thisUrl.href === argv1Url.href; // true only when invoked via that bin/script
})();

export class Cables extends CablesModule
{

    static COMMAND_NAME_EXPORT = "export";
    static COMMAND_NAME_IMPORT = "import";
    static COMMAND_NAME_UPLOAD = "upload";
    static COMMAND_NAME_BUILD = "build";

    /**
     *
     * @type {Array<CommandDefinition>}
     */
    static commands = [
        {
            "name": Cables.COMMAND_NAME_EXPORT,
            "description": "Export patches from " + CablesModule.CABLES_URL.hostname,
            "class": CablesExport,
        },
        {
            "name": Cables.COMMAND_NAME_IMPORT,
            "description": "Import patches to " + CablesModule.CABLES_URL.hostname,
            "class": CablesImport,
        },
        {
            "name": Cables.COMMAND_NAME_UPLOAD,
            "description": "Upload assets to patches on " + CablesModule.CABLES_URL.hostname,
            "class": CablesUpload,
        },
        {
            "name": Cables.COMMAND_NAME_BUILD,
            "description": "Build a patch export locally",
            "class": CablesBuild,
        },
    ];

    /**
     *
     * @param {boolean} [visibleOnly=false]
     * @returns {Array<CommandDefinition>}
     */
    static getCommands(visibleOnly = false)
    {
        let commands = Cables.commands;
        if (visibleOnly) commands = commands.filter((command) => { return command.visible !== false; });
        return commands;
    }

    constructor(asCli = false)
    {
        super(asCli);
        this._commandModule = null;
        const commands = Cables.getCommands(true);
        const commandRows = commands.map((command) =>
        {
            return {
                "name": command.name,
                "description": command.description
            };
        });
        this._commandUsage = {
            "header": "Commands:",
            "content": commandRows,
        };
    }

    /**
     *
     * @returns {string}
     */
    getCommandName()
    {
        return "";
    }

    /**
     *
     * @returns {boolean}
     */
    requireApiKey()
    {
        return false;
    }

    /**
     * run raw command, use: export, upload, import methods instead. otherwise define `command` in options
     *
     * @param {import("./src/module.js").ModuleOptions} [options]
     * @throws {Error}
     * @returns {Promise<import("./src/module.js").ModuleRunResult>}
     */
    async run(options = {})
    {
        let cliModule = null;
        try
        {
            await super.run(options);
            if (this.getModuleOption(CablesModule.MODULE_OPTION_VERSION)) return this.getResult();
            const commandParam = this.getModuleOption(CablesModule.MODULE_OPTION_COMMAND);
            if (commandParam)
            {
                const command = this.getCommand(commandParam);
                cliModule = new command.class(this._cli);
                this._commandModule = cliModule;
                return await cliModule.run(options);
            }
        }
        catch (e)
        {
            if (e instanceof UsageError)
            {
                if (this._cli)
                {
                    if (cliModule)
                    {
                        this.log.info(cliModule.getUsageInfo());
                    }
                    else
                    {
                        this.log.info(this.getUsageInfo());
                    }
                }
            }
            if (this._cli) throw e;
            const resultModule = cliModule || this;
            resultModule.log.error(e.message, e.cause ? e.cause : "");
            throw Object.assign(e, { "result": resultModule.getResult(false) });
        }

    }

    /**
     * export cables patch
     *
     * @param {import("./src/export.js").ExportModuleOptions} [options]
     * @returns {Promise<import("./src/export.js").ExportModuleRunResult>}
     */
    async export(options = {})
    {
        options.command = Cables.COMMAND_NAME_EXPORT;
        return this.run(options);
    }

    /** import cables patch
     *
     * @param {import("./src/import.js").ImportModuleOptions} [options]
     * @returns {Promise<import("./src/import.js").ImportModuleRunResult>}
     */
    async import(options = {})
    {
        options.command = Cables.COMMAND_NAME_IMPORT;
        return this.run(options);
    }

    /**
     * upload assets to cables patch
     *
     * @param {import("./src/upload.js").UploadModuleOptions} [options]
     * @returns {Promise<import("./src/upload.js").UploadModuleRunResult>}
     */
    async upload(options = {})
    {
        options.command = Cables.COMMAND_NAME_UPLOAD;
        return this.run(options);
    }

    /**
     * build patch export
     *
     * @param {import("./src/build.js").BuildModuleOptions} [options]
     * @returns {Promise<import("./src/module.js").ModuleRunResult>}
     */
    async build(options = {})
    {
        options.command = Cables.COMMAND_NAME_BUILD;
        return this.run(options);
    }

}

if (runningAsCli)
{
    const cli = new Cables(runningAsCli);
    const versionArgs = commandLineArgs([{ "name": Cables.MODULE_OPTION_VERSION, "alias": "v", "type": Boolean }], { "partial": true });
    if (!versionArgs[Cables.MODULE_OPTION_VERSION])
    {
        const packageJson = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url)).toString());
        cli.log.info("cables-cli v" + packageJson.version);
    }
    cli.run().then(() =>
    {
        const ranModule = cli._commandModule || cli;
        if (ranModule.getModuleOption(Cables.MODULE_OPTION_HELP) || ranModule.getModuleOption(Cables.MODULE_OPTION_VERSION)) return;
        cli.log.info("DONE");
    }).catch((e) =>
    {
        const help = cli.getModuleOption(Cables.MODULE_OPTION_HELP);
        const noCommand = e instanceof UsageError && !cli.getModuleOption(Cables.MODULE_OPTION_COMMAND);
        if (help) return;
        process.exitCode = 1;
        if (noCommand) return;
        let message = e.toString();
        if (e.cause && e.cause.code) message += " " + e.cause.code;
        cli.log.error(message);
        cli.log.error("FAILED");

    });
}
