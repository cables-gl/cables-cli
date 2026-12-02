import process from "node:process";
import commandLineUsage from "command-line-usage";
import commandLineArgs from "command-line-args";
import prompt from "prompt";
import * as os from "node:os";
import path from "path";
import { parse, stringify } from "ini";
import fs from "fs";
import { UsageError } from "./usage_error.js";
import { Logger } from "./logger.js";
import { Cables } from "../index.js";

/** @typedef {import("../index.js".CommandDefinition} CommandDefinition */
/**
 * @typedef {Object} ModuleOptions
 * @property [command]
 * @property [apikey]
 * @property [url]
 * @property [help]
 * @property [dev]
 */

/**
 * @typedef {Object} ModuleRunResult
 * @property {boolean} success
 * @property {import("./logger").LogEntry} [error] last error with full information
 * @property {Array<import("./logger").LogEntry>} [log] array of lines logged during run
 */

/**
 * @typedef {Object} CliOptionDefinition
 * @property {string} name
 * @property {any} type
 * @property {string} [alias]
 * @property {string} [description]
 * @property {string} [typeLabel]
 * @property {boolean} [multiple=false]
 * @property {boolean} [required=false]
 * @property {any} [defaultValue]
 * @property {boolean} [defaultValueBoolean]
 * @property {boolean} [hidden]
 * @property {boolean} [defaultOption]
 * @property {String|Array<String>} [group]
 */

/**
 * @abstract
 */
export class CablesModule {
    static CONFIG_FILENAME = ".cablesrc";
    static CABLES_EXPORT_FILE_ENDING = ".cables";

    static CABLES_URL = new URL("https://cables.gl");
    static CABLES_DEV_URL = new URL("https://dev.cables.gl");

    static MODULE_OPTION_COMMAND = "command";
    static MODULE_OPTION_API_KEY = "apikey";
    static MODULE_OPTION_BASE_URL = "url";
    static MODULE_OPTION_HELP = "help";
    static MODULE_OPTION_USE_DEV = "dev";
    static MODULE_OPTION_LOGLEVEL = "loglevel";
    static MODULE_OPTION_VERSION = "version";

    /**
     *
     * @param {boolean} [runningAsCli=false] are we running via cli or form a library, usually set automatically via context
     */
    constructor(runningAsCli = false) {
        this._cli = runningAsCli;
        this.log = new Logger({ "silent": !this._cli });
        this._baseUrl = CablesModule.CABLES_URL;

        this._localConfigFileLocation = null;
        this._localConfig = {};
        this._localConfigFileLocation = path.join(os.homedir(), CablesModule.CONFIG_FILENAME);
        this._localConfig = this._readLocalConfig();

        this._moduleOptions = {};
        this._commandUsage = {};
        this._spinner = null;
        this._spinnerLabel = "";

        /**
         * @type Array<CliOptionDefinition>
         * @private
         */
        this._cliOptions = [];

        /**
         * @type Array<CliOptionDefinition>
         * @private
         */
        this._globalCliOptions = [
            {
                "name": CablesModule.MODULE_OPTION_BASE_URL,
                "description": "Specify base URL of cables api to use (for local development)",
                "type": String,
                "typeLabel": "URL"
            },
            {
                "name": CablesModule.MODULE_OPTION_API_KEY,
                "description": "Define apikey on the command line, overriding anything that might be in ~/.cablesrc",
                "type": String,
            },
            {
                "name": CablesModule.MODULE_OPTION_LOGLEVEL,
                "description": "Loglevel",
                "type": String,
                "typeLabel": "<debug|verbose|{underline info}|warn|error>",
                "defaultValue": "info"
            },
            {
                "name": CablesModule.MODULE_OPTION_USE_DEV,
                "alias": "D",
                "description": "Use " + CablesModule.CABLES_DEV_URL.hostname + " instead of " + CablesModule.CABLES_URL.hostname,
                "type": String,
                "typeLabel": "<true|{underline false}>",
                "defaultValueBoolean": false
            },
            {
                "name": CablesModule.MODULE_OPTION_HELP,
                "alias": "h",
                "type": Boolean,
                "defaultValue": false
            },
            {
                "name": CablesModule.MODULE_OPTION_VERSION,
                "alias": "v",
                "description": "Output version number",
                "type": Boolean,
                "defaultValue": false
            },
            {
                "name": CablesModule.MODULE_OPTION_COMMAND,
                "type": String,
                "defaultOption": true,
            },

        ];
    }

    get cliOptions() {
        return this._cliOptions;
    }

    /**
     * @abstract
     * @returns {boolean}
     */
    requireApiKey()
    {
        return false;
    }

    /**
     * get usage output string for current context
     *
     * @returns {string}
     */
    getUsageInfo()
    {
        const options = this._getModuleOptionDefinitions();
        const width = process.stdout.columns || 120;
        const tableOptions = {
            "maxWidth": width,
            "padding": { "left": "  ", "right": " " },
            "columns": [
                { "name": "option", "noWrap": true },
                { "name": "description" }
            ]
        };

        let cablesLogo = "";
        cablesLogo += "     ____       ________  ___________             ______      ______\n";
        cablesLogo += "._(//   /   ___)\\_     /(_\\___      /(___        /     /     /     /\n";
        cablesLogo += "|     _/___)\\ _  /        _  /          /______)/    _/(___ /     /(_____..___\n";
        cablesLogo += "|_    \\/      / _         /_/    _/   _//      /    _)     / ____        ||  //\n";
        cablesLogo += " /          _/  /        /_\\     \\    \\(      /     \\    _/   _ /       _||_/\n";
        cablesLogo += "/___________)__/        __________\\____________\\______       \\\\/________)diP\n";
        cablesLogo += "- ------------/________/------------------------------\\_______\\------------- -\n";

        const banner = {
            "content": cablesLogo,
            "raw": true
        };
        const header = {
            "header": "Usage:",
            "content": "cables " + (this.getCommandName() || "<command>") + " [options]",
        };
        const localOptions = options.filter(
            (option) =>
            {
                return !option.hidden && option.name !== CablesModule.MODULE_OPTION_COMMAND && !this._globalCliOptions.find((o) => { return o.name === option.name; });
            });
        let commandOptions = {};
        if (localOptions.length > 0)
        {
            commandOptions = {
                "header": "Options:",
                "optionList": localOptions,
                "tableOptions": tableOptions
            };
        }

        const optionGroups = this.getOptionGroups();
        const groupSections = [];
        Object.keys(optionGroups).forEach((group) =>
        {
            const hasOptions = localOptions.some((option) => { return [].concat(option.group || []).includes(group); });
            if (!hasOptions) return;
            commandOptions.group = "_none";
            groupSections.push({
                "header": optionGroups[group],
                "optionList": localOptions,
                "group": group,
                "tableOptions": tableOptions
            });
        });

        let globalOptions = {};
        let examples = {};
        examples = {
                "header": "Example:",
                "content": this.getCliExample(),
                "tableOptions": tableOptions
        };

        if (this.getCommandName()) {
            globalOptions = {
                "header": "Global Options:",
                "optionList": this._globalCliOptions.filter((option) => { return option.name !== CablesModule.MODULE_OPTION_COMMAND; }),
                "tableOptions": tableOptions
            };
        } else {
            globalOptions = {
                "header": "Documentation:",
                "content": "visit: https://github.com/cables-gl/cables-cli"
            }
        }

        let commandUsage = this._commandUsage;
        if (commandUsage && commandUsage.content) commandUsage = { ...commandUsage, "content": { "data": commandUsage.content, "options": { "maxWidth": width } } };

        const infoTable = [banner, header, examples];
        if (this.getCommandName()) {
            infoTable.push(commandOptions, ...groupSections);
        } else {
            infoTable.push(commandUsage);
        };
        infoTable.push(globalOptions);
        return commandLineUsage(infoTable);
    }

    /**
     *
     * @param {ModuleOptions & Object<String, any>} options
     * @throws UsageError
     */
    async initModule(options = {})
    {
        options = this._convertLibraryOptions(options);
        let moduleOptionDefinitions = this._getModuleOptionDefinitions();
        const parsedDefinitions = moduleOptionDefinitions.map((definition) =>
        {
            const parsedDefinition = { ...definition };
            delete parsedDefinition.defaultValue;
            delete parsedDefinition.group;
            return parsedDefinition;
        });

        let commandLineOptions = {};
        if (this._cli && this.getCommandName())
        {
            const globalDefinitions = parsedDefinitions.filter((d) => { return this._globalCliOptions.find((o) => { return o.name === d.name; }); });
            const commandDefinitions = parsedDefinitions.filter((d) => { return d.name !== CablesModule.MODULE_OPTION_COMMAND; });
            const mainOptions = commandLineArgs(globalDefinitions, { "stopAtFirstUnknown": true });
            commandLineOptions = commandLineArgs(commandDefinitions, { "argv": mainOptions._unknown || [] });
            delete mainOptions._unknown;
            commandLineOptions = { ...mainOptions, ...commandLineOptions };
        }
        else
        {
            parsedDefinitions.forEach((d) => { if (d.name !== CablesModule.MODULE_OPTION_COMMAND) delete d.defaultOption; });
            commandLineOptions = commandLineArgs(parsedDefinitions, {
                "stopAtFirstUnknown": !this.getCommandName(),
                "partial": !this._cli
            });
        }

        /** @type {Object<String, any>} */
        const moduleOptions = {};
        moduleOptionDefinitions.forEach((moduleOptionDefinition) =>
        {
            const optionName = moduleOptionDefinition.name;
            if (commandLineOptions.hasOwnProperty(optionName))
            {
                moduleOptions[optionName] = commandLineOptions[optionName];
            }
            else if (options.hasOwnProperty(optionName))
            {
                moduleOptions[optionName] = options[optionName];
            }
            else
            {
                moduleOptions[optionName] = moduleOptionDefinition.defaultValue || moduleOptionDefinition.defaultValueBoolean;
            }

            // try to workaround the fact that type Boolean and default false do not work well
            // in commandline, we want the default for --minifyglsl to be false, but adding --minifyglsl without
            // a following "true" to enable it...
            if (moduleOptionDefinition.hasOwnProperty("defaultValueBoolean"))
            {
                if (moduleOptions.hasOwnProperty(optionName))
                {
                    if (moduleOptions[optionName] === null)
                    {
                        // option is explicitly set, but without a value (e.g. --minify)
                        if (moduleOptionDefinition.defaultValueBoolean)
                        {
                            // default value is true, we just enable this
                            moduleOptions[optionName] = moduleOptionDefinition.defaultValueBoolean;
                        }
                        else
                        {
                            // default value is false, we enable this regardless (e.g. --minifyglsl)
                            moduleOptions[optionName] = true;
                        }
                    }
                    else if (moduleOptions[optionName] === true || moduleOptions[optionName] === "true")
                    {
                        // option is explicitly set to true
                        moduleOptions[optionName] = true;
                    }
                    else if (moduleOptions[optionName] === false || moduleOptions[optionName] === "false")
                    {
                        // option is explicitly set to false
                        moduleOptions[optionName] = false;
                    }
                    else if (moduleOptions[optionName])
                    {
                        // option is set, has an explicit value, but it's neither "true" nor "false"

                        let message = "ERROR: unknown value '" + moduleOptions[optionName] + "' for --" + optionName + ", use 'true' or 'false'";
                        throw new UsageError(message);
                    }
                }
            }
        });

        if (options.command) moduleOptions.command = options.command;
        this._moduleOptions = moduleOptions;

        if (moduleOptions[CablesModule.MODULE_OPTION_LOGLEVEL]) this.log.setLogLevel(moduleOptions[CablesModule.MODULE_OPTION_LOGLEVEL]);
        if (moduleOptions[CablesModule.MODULE_OPTION_USE_DEV]) this._baseUrl = CablesModule.CABLES_DEV_URL;
        if (moduleOptions[CablesModule.MODULE_OPTION_BASE_URL]) this._baseUrl = new URL(moduleOptions[CablesModule.MODULE_OPTION_BASE_URL]);
        if (this._baseUrl.hostname.includes("local"))
        {
            // add this to suppress the warning for self-signed certificates when run locally
            const originalEmit = process.emit;
            process.emit = (name, ...args) =>
            {
                const data = args[0];
                if (name === "warning" && typeof data === "object" && data.message && data.message.includes("NODE_TLS_REJECT_UNAUTHORIZED"))
                {
                    this.log.verbose(data.message);
                    return false;
                }
                return originalEmit.call(process, name, ...args);
            };
            process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
        }
        if (moduleOptions[CablesModule.MODULE_OPTION_VERSION])
        {
            const packageJson = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url)).toString());
            this.log.info("cables-cli v" + packageJson.version);
            return;
        }

        if (moduleOptions[CablesModule.MODULE_OPTION_COMMAND])
        {
            const command = this.getCommand(moduleOptions[CablesModule.MODULE_OPTION_COMMAND]);
            if (command)
            {
                if (this.getCommandName() && moduleOptions[CablesModule.MODULE_OPTION_HELP])
                {
                    this.log.info(this.getUsageInfo());
                }
                else
                {
                    await this.assureApiKey(moduleOptions, this._baseUrl);
                    const requiredOptions = moduleOptionDefinitions.filter((d) => { return d.required; });
                    requiredOptions.forEach((ro) =>
                    {
                        if (!moduleOptions[ro.name])
                        {
                            let message = "MISSING: " + ro.description + ", use " + (this._cli ? "--" + ro.name : ro.name);
                            throw new UsageError(message);
                        }
                    });
                }
            }
            else
            {
                const commandNames = Cables.getCommands(true).map((c) => { return c.name; });
                const message = "Unknown command '" + moduleOptions[CablesModule.MODULE_OPTION_COMMAND] + "', use one of: " + commandNames.join(", ");
                throw new UsageError(message);
            }
        }
        else
        {
            const commandNames = Cables.getCommands(true).map((c) => { return c.name; });
            const message = "No command given, use one of: " + commandNames.join(",");
            throw new UsageError(message);
        }
    }

    _startSpinner()
    {
        if (!this._cli || !process.stdout.isTTY) return;
        const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
        let frame = 0;
        this._spinnerLabel = "";
        process.stdout.write("\x1b[?25l");
        this._spinner = setInterval(() =>
        {
            process.stdout.write("\r\x1b[K" + frames[frame++ % frames.length] + " " + this._spinnerLabel + "...");
        }, 80);
    }

    _stopSpinner()
    {
        if (!this._spinner) return;
        clearInterval(this._spinner);
        this._spinner = null;
        process.stdout.write("\r\x1b[K\x1b[?25h");
    }

    /**
     *
     * @param {String|null} label
     * @param {...any} args
     */
    _logStep(label, ...args)
    {
        if (this._spinner) process.stdout.write("\r\x1b[K");
        if (label) this._spinnerLabel = label;
        this.log.info(...args);
    }

    /**
     * initialize and validate options, then run the cables module
     * @param {ModuleOptions} options
     * @returns {Promise<ModuleRunResult>}
     */
    async run(options = {})
    {
        if (this._cli && this.getCommandName() !== "")
        {
            process.once("SIGINT", () =>
            {
                this._stopSpinner();
                this.log.warn("CANCELED");
                process.exit(130);
            });
        }
        await this.initModule(options);
        if (this.getModuleOption(CablesModule.MODULE_OPTION_VERSION) || this.getModuleOption(CablesModule.MODULE_OPTION_HELP)) return this.getResult();
        return this.runCommand();
    }

    /**
     *
     * @returns {Promise<ModuleRunResult>}
     */
    async runCommand()
    {
        return this.getResult();
    }

    /**
     *
     * @param {boolean} success
     * @param {Array<import("./logger").LogEntry>} logEntries
     * @returns {ModuleRunResult}
     */
    getResult(success = true, logEntries = [])
    {
        const log = [...this.log.getEntries(), ...logEntries];
        const result = { "success": success };
        if (success === false)
        {
            result.error = log[log.length - 1];
        }
        result.log = log;
        return result;
    }

    /**
     * @abstract
     * @returns {string}
     */
    getCommandName()
    {
        return "";
    }

    /**
     * headers for option groups in usage info, options use these keys in `group`
     *
     * @returns {Object<String, String>}
     */
    getOptionGroups()
    {
        return {};
    }

    /**
     * @abstract
     * @returns {String}
     */
    getCliExample()
    {
        return "cables export -p pQpie9";
    }

    /**
     *
     * @returns {ModuleOptions}
     */
    getModuleOptions()
    {
        return this._moduleOptions;
    }

    /**
     *
     * @param name
     * @returns {*}
     */
    getModuleOption(name)
    {
        return this._moduleOptions[name];
    }

    /**
     *
     * @param name
     * @returns {CommandDefinition}
     */
    getCommand(name)
    {
        return Cables.getCommands().find((c) => { return c.name === name; });
    }

    /**
     *
     * @returns {string}
     */
    getApiKey()
    {
        return this.getModuleOption(CablesModule.MODULE_OPTION_API_KEY);
    }

    /**
     *
     * @param {ModuleOptions} moduleOptions
     * @param {URL} url
     * @returns {Promise<void>}
     */
    async assureApiKey(moduleOptions, url)
    {
        if (!this.requireApiKey()) return;
        if (!moduleOptions[CablesModule.MODULE_OPTION_API_KEY])
        {
            if (this._localConfig[url.hostname]) moduleOptions[CablesModule.MODULE_OPTION_API_KEY] = this._localConfig[url.hostname];
        }
        if (!moduleOptions[CablesModule.MODULE_OPTION_API_KEY])
        {
            if (this._cli)
            {
                const promptSchema = {
                    "properties": {
                        "apikey": {
                            "type": "string",
                            "description": "API-Key for " + url.hostname,
                            "required": true
                        }
                    }
                };
                const result = await prompt.get(promptSchema);
                this._saveToLocalConfig(url.hostname, result[CablesModule.MODULE_OPTION_API_KEY]);
                moduleOptions[CablesModule.MODULE_OPTION_API_KEY] = result[CablesModule.MODULE_OPTION_API_KEY];
            }
            if (!moduleOptions[CablesModule.MODULE_OPTION_API_KEY])
            {
                throw new UsageError("Cables API-Key is required to run command '" + this.getCommandName() + "'");
            }
        }
    }

    getHttpResponseErrorMessage(responseJson, responseStatus)
    {
        if (responseStatus !== 200)
        {
            let errMessage;
            let errorText = "";
            try
            {
                const errorJson = responseJson;
                errorText = errorJson.msg || JSON.stringify(errorJson);
            }
            catch (e)
            {
                errorText = responseJson;
                // use text, see above
            }
            switch (responseStatus)
            {
            case 400:
                errMessage = "Bad request: " + errorText;
                break;
            case 403:
            case 401:
                errMessage = "Insufficient rights for " + this.getCommandName();
                if (errorText && errorText === "ERR_INVALID_APIKEY")
                {
                    errMessage += ": invalid apikey";
                }
                break;
            case 404:
                if (this._moduleOptions.patch)
                {
                    let patchIds = this._moduleOptions.patch;
                    if (Array.isArray(patchIds)) patchIds = patchIds.join(", ");
                    errMessage = "Unknown patch, check patch id: " + patchIds + " on " + this._baseUrl.origin;
                }
                else
                {
                    errMessage = "Not found: " + this.getCommandName() + " is not available on " + this._baseUrl.origin;
                }
                break;
            case 413:
                errMessage = "Over " + this.getCommandName() + " quota";
                break;
            case 500:
                errMessage = "Unknown server-error, maybe try again...";
                break;
            default:
                errMessage = "Invalid response (http code " + responseStatus + ")";
                break;
            }
            return errMessage;
        }
    }

    _getModuleOptionDefinitions()
    {
        return this._cliOptions.concat(this._globalCliOptions);
    }

    _readLocalConfig()
    {
        let configFromFile = {};
        try
        {
            const rawFile = fs.readFileSync(this._localConfigFileLocation);
            if (rawFile)
            {
                configFromFile = parse(rawFile.toString());
            }
        }
        catch (e)
        {
            // configfile not found, return empty config
        }
        return configFromFile;
    }

    _saveToLocalConfig(key, value)
    {
        if (this._cli)
        {
            delete this._localConfig[CablesModule.MODULE_OPTION_API_KEY]; // old format
            delete this._localConfig["api-key"]; // old format
            this._localConfig[key] = value;
            try
            {
                const iniText = stringify(this._localConfig);
                fs.writeFileSync(this._localConfigFileLocation, iniText);
                this.log.info(key, "saved in ~/" + CablesModule.CONFIG_FILENAME);
                this._localConfig = this._readLocalConfig();
            }
            catch (e)
            {
                throw new UsageError("failed to save " + key + " to " + this._localConfigFileLocation);
            }
        }
    }

    _convertLibraryOptions(options = {})
    {
        const definitions = this._getModuleOptionDefinitions();
        Object.keys(options)
            .forEach((optionKey) =>
            {
                const value = options[optionKey];
                const definition = definitions.find((d) => { return d.name === optionKey; });
                if (definition)
                {
                    if (definition.multiple)
                    {
                        if (!Array.isArray(value))
                        {
                            options[optionKey] = [value];
                        }
                    }
                }
            });
        return options;
    }
}
