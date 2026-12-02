import path from "path";
import fs from "fs";
import { spawn } from "child_process";
import { CablesModule } from "./module.js";
import { UsageError } from "./usage_error.js";
import { RuntimeError } from "./runtime_error.js";
import { Cables } from "../index.js";
import { CablesExport } from "./export.js";

/** @typedef {import("./module.js").ModuleOptions} ModuleOptions */
/** @typedef {import("./module.js").ModuleRunResult} ModuleRunResult */
/** @typedef {ModuleOptions & BuildOptionsData} BuildModuleOptions */

/**
 * @typedef {Object} BuildOptionsData
 * @property {string} [patch]
 * @property {string} [type]
 * @property {string[]} [env]
 * @property {boolean} [install]
 */

export class CablesBuild extends CablesModule
{

    static MODULE_OPTION_PATCH = "patch";
    static MODULE_OPTION_TYPE = "type";
    static MODULE_OPTION_DESTINATION = "destination";
    static MODULE_OPTION_INSTALL = "install";

    static BUILD_DIR = "build";

    constructor(runningAsCli = false)
    {
        super(runningAsCli);

        /**
         * @type Array<import("./module.js").CliOptionDefinition>
         * @private
         */
        this._cliOptions = [
            {
                "name": CablesBuild.MODULE_OPTION_PATCH,
                "alias": "p",
                "description": "Folder of the buildable patch export, can either be absolute or relative",
                "type": String,
                "typeLabel": "{underline ./}",
                "defaultOption": true,
                "defaultValue": "."
            },
            {
                "name": CablesBuild.MODULE_OPTION_TYPE,
                "alias": "t",
                "description": "Type of build, (default from build/webpack.config.js)",
                "type": String,
                "typeLabel": "<{underline html}|headless|patch>",
            },
            {
                "name": CablesBuild.MODULE_OPTION_DESTINATION,
                "alias": "d",
                "description": "Destination folder for the build, can either be absolute or relative",
                "type": String,
                "typeLabel": "{underline ./build/export/<type>}",
            },
            {
                "name": CablesBuild.MODULE_OPTION_INSTALL,
                "description": "Run npm install in the build folder",
                "type": Boolean,
                "defaultValue": false
            },
        ];

        this._exportModule = new CablesExport();
        const exportOptionNames = [
            CablesExport.MODULE_OPTION_INDEX_HTML,
            CablesExport.MODULE_OPTION_NO_INDEX_HTML,
            CablesExport.MODULE_OPTION_COMBINE_JS,
            CablesExport.MODULE_OPTION_ASSET_EXPORT,
            CablesExport.MODULE_OPTION_FLAT_EXPORT,
            CablesExport.MODULE_OPTION_MINIFY,
            CablesExport.MODULE_OPTION_NO_MINIFY,
            CablesExport.MODULE_OPTION_SOURCEMAPS,
            CablesExport.MODULE_OPTION_MINIFY_GLSL,
            CablesExport.MODULE_OPTION_CLEAN
        ];
        this._exportModule.cliOptions.forEach((exportOption) =>
        {
            if (!exportOptionNames.includes(exportOption.name)) return;
            const option = Object.assign({}, exportOption);
            delete option.defaultValue;
            delete option.defaultValueBoolean;
            this.cliOptions.push(option);
        });
    }

    /**
     *
     * @returns {Object<String, String>}
     */
    getOptionGroups()
    {
        return this._exportModule.getOptionGroups();
    }

    /**
     *
     * @returns {string}
     */
    getCommandName()
    {
        return Cables.COMMAND_NAME_BUILD;
    }

    /**
     *
     * @returns {String}
     */
    getCliExample()
    {
        return "cables build -p ./patch -d ./dist";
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
     * @returns {Promise<ModuleRunResult>}
     */
    async runCommand()
    {
        const givenDir = path.resolve(this.getModuleOption(CablesBuild.MODULE_OPTION_PATCH));
        let buildDir = path.join(givenDir, CablesBuild.BUILD_DIR);
        if (!fs.existsSync(path.join(buildDir, "webpack.config.js")) && fs.existsSync(path.join(givenDir, "webpack.config.js"))) buildDir = givenDir;
        if (!fs.existsSync(path.join(buildDir, "webpack.config.js")) || !fs.existsSync(path.join(buildDir, "package.json")))
        {
            throw new UsageError("no buildable export in " + givenDir + ", export with: cables export -t patch --buildable");
        }

        const nodeModules = path.join(buildDir, "node_modules");
        if (this.getModuleOption(CablesBuild.MODULE_OPTION_INSTALL) || !fs.existsSync(nodeModules))
        {
            this.log.info("installing dependencies in " + buildDir + " ...");
            const isWindows = process.platform === "win32";
            const installCode = await this._runCommand(isWindows ? "npm.cmd" : "npm", ["install"], buildDir, isWindows);
            if (installCode !== 0) throw new RuntimeError("npm install failed in " + buildDir + " (exit code " + installCode + ")");
        }

        const webpackCli = path.join(nodeModules, "webpack-cli", "bin", "cli.js");
        if (!fs.existsSync(webpackCli)) throw new RuntimeError("webpack-cli is not installed in " + buildDir + ", run with --" + CablesBuild.MODULE_OPTION_INSTALL);

        // options not given on the command line keep value from build/webpack.config.js
        const webpackArgs = [webpackCli];
        const type = this.getModuleOption(CablesBuild.MODULE_OPTION_TYPE);
        if (type) webpackArgs.push("--env", "type=" + type);
        const assets = this.getModuleOption(CablesExport.MODULE_OPTION_ASSET_EXPORT);
        if (assets) webpackArgs.push("--env", "assets=" + assets);

        const destination = this.getModuleOption(CablesBuild.MODULE_OPTION_DESTINATION);
        const clean = this.getModuleOption(CablesExport.MODULE_OPTION_CLEAN);
        if (destination)
        {
            const outputDir = path.resolve(destination);
            if (clean)
            {
                const relativeCwd = path.relative(outputDir, process.cwd());
                const relativeBuild = path.relative(outputDir, buildDir);
                if (!relativeCwd.startsWith("..") && !path.isAbsolute(relativeCwd))
                {
                    throw new UsageError("--" + CablesExport.MODULE_OPTION_CLEAN + " would remove the current working directory, use a subfolder as destination");
                }
                if (!relativeBuild.startsWith("..") && !path.isAbsolute(relativeBuild))
                {
                    throw new UsageError("--" + CablesExport.MODULE_OPTION_CLEAN + " would remove the buildable export, use another folder as destination");
                }
            }
            webpackArgs.push("--env", "output=" + outputDir);
            webpackArgs.push("--env", "clean=" + (clean ? "true" : "false"));
        }
        else if (clean)
        {
            webpackArgs.push("--env", "clean=true");
        }

        const boolOpts = [
            CablesExport.MODULE_OPTION_INDEX_HTML,
            CablesExport.MODULE_OPTION_COMBINE_JS,
            CablesExport.MODULE_OPTION_FLAT_EXPORT,
            CablesExport.MODULE_OPTION_MINIFY,
            CablesExport.MODULE_OPTION_SOURCEMAPS,
            CablesExport.MODULE_OPTION_MINIFY_GLSL,
            CablesExport.MODULE_OPTION_CLEAN
        ];
        boolOpts.forEach((optionName) =>
        {
            let value = this.getModuleOption(optionName);
            if (value === undefined) return;
            if (value === null || value === true) value = "true";
            if (value === false) value = "false";
            if (value !== "true" && value !== "false") throw new UsageError("unknown value '" + value + "' for --" + optionName + ", use 'true' or 'false'");
            webpackArgs.push("--env", optionName + "=" + value);
        });
        if (this.getModuleOption(CablesExport.MODULE_OPTION_NO_MINIFY)) webpackArgs.push("--env", CablesExport.MODULE_OPTION_MINIFY + "=false");
        if (this.getModuleOption(CablesExport.MODULE_OPTION_NO_INDEX_HTML)) webpackArgs.push("--env", CablesExport.MODULE_OPTION_INDEX_HTML + "=false");

        this.log.info("building in " + buildDir + " ...");
        const buildCode = await this._runCommand(process.execPath, webpackArgs, buildDir, false);
        if (buildCode !== 0) throw new RuntimeError("build failed (exit code " + buildCode + ")");

        return this.getResult();
    }

    /**
     *
     * @param {String} command
     * @param {String[]} args
     * @param {String} cwd
     * @param {Boolean} shell
     * @returns {Promise<Number>}
     */
    _runCommand(command, args, cwd, shell)
    {
        return new Promise((resolve, reject) =>
        {
            const child = spawn(command, args, { "cwd": cwd, "stdio": "inherit", "shell": shell });
            child.on("error", reject);
            child.on("close", (code) => { resolve(code === null ? 1 : code); });
        });
    }
}
