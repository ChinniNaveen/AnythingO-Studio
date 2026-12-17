# AI film production workflow

In Flows, choose **AI film production (guided)** from the Examples menu and select **Run workflow**. This template guides one shot per run; repeat it for additional shots and save each run's results from the run panel.

1. Enter the film, character, style, shot and environmental rhythm.
2. Use the character brief to create and compare variations in Midjourney or another image tool. At the next screen, record the selected image's URL or local path and version notes.
3. Optionally build a set in Scene Studio using Topview or Blender. Record the exported frame path or URL and the camera notes. The workflow stores the reference; it does not automatically open Studio or import the frame.
4. Review and approve the combined shot prompt. Generate the clip manually in Dreamina or another tool, then enter its file path or URL. For API generation, first configure the **Generate video via API** step as described below.
5. Review the clip, then edit and align the audio in your chosen editor. Record the final export, soundtrack and resolution. Download the workflow results to keep the handoff.

## Configuring a video API

Select the **Generate video via API** node before running. Replace its example URL and JSON body with the endpoint and request schema for your chosen provider. Configure polling and result selection if the service creates asynchronous jobs, and enter the bearer token in the node's session-only token field. The initial URL and JSON are placeholders, not a working provider integration. Choose **API** on the shot-planning screen only after this setup.

The template passes `{{steps.shot_prompt}}` and `{{vars.reference}}` to the example body. Change these fields to match your provider. A local file path is not automatically uploaded; use an image source accepted by the provider, such as an accessible URL or supported asset ID. Review provider requirements, usage charges, and access before making requests. Test the setup with one shot first.

For manual Midjourney and Dreamina use, no API credentials are required in Flows. Image and video generation, audio editing, and upscaling happen in those external tools; this template records their outputs and approvals. The workflow does not create a video or upscale it by itself.
