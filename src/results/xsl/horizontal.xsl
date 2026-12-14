<?xml version="1.0" encoding="utf-8"?>
<!-- Test Sequencer XML report style sheet: horizontal. One table row per step result, sequence calls
     indented under their call step. (c) 2026 TestFlow Technologies Inc. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" encoding="utf-8" indent="yes"/>

  <xsl:template match="/">
    <html>
      <head>
        <meta charset="utf-8"/>
        <title>Test Report</title>
        <style>
          body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:12px;margin:16px}
          table{border-collapse:collapse;margin:6px 0}
          th,td{border:1px solid #ddd;padding:3px 8px;text-align:left}
          th{font-size:11px;text-transform:uppercase;color:#555}
          .hdr th,.hdr td{border:none;text-transform:none;font-size:12px}
          .Passed{color:green}.Failed,.Error{color:red;font-weight:600}.Skipped,.Terminated{color:darkorange}
          .sim{font-size:10px;border:1px solid #b7791f;color:#b7791f;border-radius:3px;padding:0 3px}
          .num{text-align:right}
        </style>
      </head>
      <body>
        <xsl:apply-templates select="Reports/Report"/>
      </body>
    </html>
  </xsl:template>

  <xsl:template match="Report[@Type='Batch']">
    <h3>Batch Report</h3>
    <p>Batch Serial Number: <xsl:value-of select="@BatchSerialNumber"/></p>
    <table>
      <tr><th>Test Socket</th><th>UUT Serial Number</th><th>UUT Result</th></tr>
      <xsl:for-each select="UUTLink">
        <tr><td class="num"><xsl:value-of select="@Socket"/></td><td><a href="#uut{@Link}"><xsl:value-of select="@SerialNumber"/></a></td>
          <td class="{@UUTResult}"><xsl:value-of select="@UUTResult"/></td></tr>
      </xsl:for-each>
    </table>
    <hr/>
  </xsl:template>

  <xsl:template match="Report">
    <a name="uut{@Link}"/>
    <h3><xsl:value-of select="@Title"/></h3>
    <table class="hdr">
      <tr><th>Station ID:</th><td><xsl:value-of select="@StationID"/></td></tr>
      <tr><th>Serial Number:</th><td><xsl:value-of select="@UUTSerialNumber"/></td></tr>
      <tr><th>Operator:</th><td><xsl:value-of select="Prop[@Name='StationInfo']/Prop[@Name='LoginName']/Value"/></td></tr>
      <tr><th>Start:</th><td><xsl:value-of select="Prop[@Name='StartDateTime']/Value"/></td></tr>
      <tr><th>Execution Time:</th><td><xsl:value-of select="@ExecutionTime"/> seconds</td></tr>
      <tr><th>Number of Results:</th><td><xsl:value-of select="@StepCount"/></td></tr>
      <tr><th>UUT Result:</th><td class="{@UUTResult}"><xsl:value-of select="@UUTResult"/></td></tr>
    </table>
    <xsl:if test="Prop[@Name='FailureChain']">
      <table>
        <tr><th>Failure Chain: Step</th><th>Sequence</th><th>Sequence File</th></tr>
        <xsl:for-each select="Prop[@Name='FailureChain']/Value/Prop">
          <tr><td><a href="#{Prop[@Name='ResultId']/Value}"><xsl:value-of select="Prop[@Name='StepName']/Value"/></a></td>
            <td><xsl:value-of select="Prop[@Name='Sequence']/Value"/></td><td><xsl:value-of select="Prop[@Name='SequenceFile']/Value"/></td></tr>
        </xsl:for-each>
      </table>
    </xsl:if>
    <table>
      <tr><th>Step</th><th>Status</th><th>Measurement</th><th>Units</th><th>Low Limit</th><th>High Limit</th><th>Comparison Type</th><th>Module Time</th></tr>
      <xsl:apply-templates select="Prop[@Name='MainSequenceResults']/Prop[@Name='TS']/Prop[@Name='SequenceCall']/Prop[@Name='ResultList']/Value/Prop[@Type='TEResult']">
        <xsl:with-param name="depth" select="0"/>
      </xsl:apply-templates>
    </table>
    <hr/>
  </xsl:template>

  <xsl:template match="Prop[@Type='TEResult']">
    <xsl:param name="depth"/>
    <tr>
      <td>
        <a name="{@ID}"/>
        <span style="padding-left:{$depth * 16}px"><xsl:value-of select="Prop[@Name='TS']/Prop[@Name='StepName']/Value"/></span>
      </td>
      <td class="{Prop[@Name='Status']/Value}"><xsl:value-of select="Prop[@Name='Status']/Value"/></td>
      <td class="num">
        <xsl:value-of select="Prop[@Name='Numeric' or @Name='String' or @Name='PassFail']/Value"/>
        <xsl:if test="Prop[@Name='Simulated']/Value='True'"> <span class="sim">Simulated</span></xsl:if>
      </td>
      <td><xsl:value-of select="Prop[@Name='Units']/Value"/></td>
      <td class="num"><xsl:value-of select="Prop[@Name='Limits']/Prop[@Name='Low']/Value"/></td>
      <td class="num"><xsl:value-of select="Prop[@Name='Limits']/Prop[@Name='High']/Value"/></td>
      <td><xsl:value-of select="Prop[@Name='Comp']/Value"/></td>
      <td class="num"><xsl:value-of select="Prop[@Name='TS']/Prop[@Name='ModuleTime']/Value"/></td>
    </tr>
    <xsl:for-each select="Prop[@Name='Measurement']/Value/Prop">
      <tr>
        <td><span style="padding-left:{$depth * 16 + 16}px"><xsl:value-of select="@Name"/></span></td>
        <td class="{Prop[@Name='Status']/Value}"><xsl:value-of select="Prop[@Name='Status']/Value"/></td>
        <td class="num"><xsl:value-of select="Prop[@Name='Data']/Value"/></td>
        <td><xsl:value-of select="Prop[@Name='Units']/Value"/></td>
        <td class="num"><xsl:value-of select="Prop[@Name='Limits']/Prop[@Name='Low']/Value"/></td>
        <td class="num"><xsl:value-of select="Prop[@Name='Limits']/Prop[@Name='High']/Value"/></td>
        <td><xsl:value-of select="Prop[@Name='Comp']/Value"/></td>
        <td/>
      </tr>
    </xsl:for-each>
    <xsl:if test="Prop[@Name='Error']/Prop[@Name='Occurred']/Value='True'">
      <tr><td colspan="8" class="Error">Error Message: <xsl:value-of select="Prop[@Name='Error']/Prop[@Name='Msg']/Value"/>
        [Error Code: <xsl:value-of select="Prop[@Name='Error']/Prop[@Name='Code']/Value"/>]</td></tr>
    </xsl:if>
    <xsl:apply-templates select="Prop[@Name='TS']/Prop[@Name='SequenceCall']/Prop[@Name='ResultList']/Value/Prop[@Type='TEResult']">
      <xsl:with-param name="depth" select="$depth + 1"/>
    </xsl:apply-templates>
  </xsl:template>
</xsl:stylesheet>
